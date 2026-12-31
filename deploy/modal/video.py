"""Video clips with voice and sound on your own Modal account. docs/video-on-modal.md says how to use it.

The model is LTX-2.3 (Lightricks). Read its licence before you offer this to others:
https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2
"""

import modal

MODEL = "diffusers/LTX-2.3-Distilled-Diffusers"
REVISION = "432e0d3c2d1769aaa4d295f9243f7062bf6b47ee"
DIFFUSERS = "git+https://github.com/huggingface/diffusers@0fe91f0368fa636e43701120873fd4270a2e0915"
FPS = 24
PIXELS = 704 * 1248


def download():
    from huggingface_hub import snapshot_download

    snapshot_download(MODEL, revision=REVISION)


maker_image = (
    modal.Image.debian_slim(python_version="3.13")
    .apt_install("git")
    .uv_pip_install(
        "accelerate==1.16.0",
        "av==19.1.0",
        "huggingface-hub==2.8.0",
        "numpy==2.5.5",
        "pillow==13.0.0",
        "sentencepiece==0.2.3",
        "torch==2.16.0",
        "torchaudio==2.11.1",
        "torchvision==0.29.2",
        "transformers==5.27.1",
        DIFFUSERS,
    )
    .run_function(download, timeout=3000)
)
web_image = modal.Image.debian_slim(python_version="3.13").uv_pip_install("fastapi==0.169.1")
app = modal.App("picassio-video")


# Three machines at most, so that a film is ready sooner. Each has its own start, and stops 30 seconds
# after its last clip. MODAL_AT_ONCE in apps/server/src/generate/catalog.ts says the same number.
@app.cls(
    image=maker_image,
    gpu="A100-80GB",
    memory=100_000,
    timeout=900,
    startup_timeout=600,
    max_containers=3,
    scaledown_window=30,
)
class Maker:
    @modal.enter()
    def load(self):
        import time

        # Modal charges from here on, also while nothing is made.
        self.counted_until = time.monotonic()

        import torch
        from diffusers import LTX2ImageToVideoPipeline, LTX2Pipeline

        kind = {"revision": REVISION, "torch_dtype": torch.bfloat16}
        self.from_picture = LTX2ImageToVideoPipeline.from_pretrained(MODEL, **kind)
        self.from_picture.vae.enable_tiling()
        self.from_words = LTX2Pipeline.from_pipe(self.from_picture, torch_dtype=torch.bfloat16)

    @modal.method()
    def make(self, prompt: str, seconds: int, shape: str | None, sound: bool, seed: int, picture: bytes | None):
        import io
        import time

        import torch
        from diffusers.pipelines.ltx2.utils import DISTILLED_SIGMA_VALUES
        from diffusers.utils import encode_video
        from PIL import Image, ImageOps

        still = Image.open(io.BytesIO(picture)).convert("RGB") if picture else None
        wide, high = map(int, shape.split(":")) if shape else still.size if still else (16, 9)
        scale = (PIXELS / (wide * high)) ** 0.5
        width, height = (max(256, round(side * scale / 32) * 32) for side in (wide, high))
        pipe = self.from_picture if still else self.from_words
        # Both share their parts, which move to the graphics card only while they work.
        pipe.remove_all_hooks()
        pipe.enable_model_cpu_offload()
        video, audio = pipe(
            **({"image": ImageOps.fit(still, (width, height))} if still else {}),
            prompt=prompt,
            width=width,
            height=height,
            num_frames=round(seconds * FPS / 8) * 8 + 1,
            frame_rate=float(FPS),
            # The model was made for exactly these steps, without guidance.
            sigmas=DISTILLED_SIGMA_VALUES,
            guidance_scale=1.0,
            audio_guidance_scale=1.0,
            stg_scale=0.0,
            audio_stg_scale=0.0,
            modality_scale=1.0,
            audio_modality_scale=1.0,
            generator=torch.Generator("cuda").manual_seed(seed),
            output_type="np",
            return_dict=False,
        )
        rate = pipe.vocoder.config.output_sampling_rate
        voice = {"audio": audio[0].float().cpu(), "audio_sample_rate": rate} if sound else {}
        encode_video(video[0], fps=FPS, output_path="/tmp/clip.mp4", **voice)
        with open("/tmp/clip.mp4", "rb") as file:
            clip = file.read()
        # Everything since the clip before: the start, the wait, and the work.
        before, self.counted_until = self.counted_until, time.monotonic()
        return clip, self.counted_until - before


@app.function(image=web_image, max_containers=2)
@modal.concurrent(max_inputs=50)
@modal.asgi_app(label="picassio-video", requires_proxy_auth=True)
def web():
    import base64

    from fastapi import FastAPI, HTTPException, Response
    from pydantic import BaseModel, Field

    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    class Clip(BaseModel):
        prompt: str = Field(min_length=1, max_length=5000)
        seconds: int = Field(ge=2, le=10)
        shape: str | None = Field(None, pattern=r"^[1-9]\d?:[1-9]\d?$")
        sound: bool = True
        seed: int = Field(ge=0, lt=2**32)
        picture: str | None = Field(None, max_length=20_000_000)

    @api.get("/")
    def ready():
        return {"model": "ltx-2.3"}

    @api.post("/clips")
    def start(clip: Clip):
        picture = base64.b64decode(clip.picture) if clip.picture else None
        call = Maker().make.spawn(clip.prompt, clip.seconds, clip.shape, clip.sound, clip.seed, picture)
        return {"id": call.object_id}

    def find(id: str):
        try:
            return modal.FunctionCall.from_id(id)
        except modal.exception.Error:
            raise HTTPException(404, "There is no such clip.")

    @api.get("/clips/{id}")
    def look(id: str):
        call = find(id)
        try:
            video, seconds = call.get(timeout=0)
        except TimeoutError:
            return Response(status_code=202)
        except modal.exception.NotFoundError:
            raise HTTPException(404, "There is no such clip.")
        except Exception as error:
            # 410: it is over, and asking again does not help.
            raise HTTPException(410, f"The clip could not be made: {type(error).__name__}.")
        return Response(video, media_type="video/mp4", headers={"x-seconds": f"{seconds:.1f}"})

    @api.delete("/clips/{id}")
    def stop(id: str):
        find(id).cancel()
        return {}

    return api
