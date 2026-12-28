"""One test: our own fox picture becomes a 5 second clip, with two free models. Hard limits on time and machines."""
import time
import modal

WAN = "Wan-AI/Wan2.2-TI2V-5B-Diffusers"
TURBO = "hum-ma/Wan2.2-TI2V-5B-Turbo-GGUF"

def fetch():
    from huggingface_hub import hf_hub_download, snapshot_download, list_repo_files
    snapshot_download(WAN)
    name = next(f for f in list_repo_files(TURBO) if "Q8_0" in f and f.endswith(".gguf"))
    hf_hub_download(TURBO, name)

image = (
    modal.Image.debian_slim(python_version="3.13")
    .apt_install("ffmpeg")
    .uv_pip_install("torch", "torchvision", "diffusers", "transformers>=5", "accelerate", "ftfy", "gguf",
                    "imageio", "imageio-ffmpeg", "pillow", "sentencepiece", "huggingface-hub")
    .run_function(fetch, timeout=1800)
)
app = modal.App("picassio-test", image=image)

@app.function(gpu="A100-40GB", timeout=900, max_containers=1, scaledown_window=2, memory=48000)
def make(picture: bytes, prompt: str):
    import io, glob, os, torch
    from PIL import Image
    from diffusers import (AutoencoderKLWan, GGUFQuantizationConfig, UniPCMultistepScheduler,
                           WanImageToVideoPipeline, WanTransformer3DModel)
    from diffusers.utils import export_to_video
    begin = time.time()
    vae = AutoencoderKLWan.from_pretrained(WAN, subfolder="vae", torch_dtype=torch.float32)
    pipe = WanImageToVideoPipeline.from_pretrained(WAN, vae=vae, torch_dtype=torch.bfloat16)
    vae.enable_tiling()
    pipe.enable_model_cpu_offload()
    out, done = {"load": time.time() - begin}, []
    yield "load", (out["load"], b"")
    still = Image.open(io.BytesIO(picture)).convert("RGB").resize((704, 1248))
    def clip(name, **more):
        start = time.time()
        frames = pipe(image=still, prompt=prompt, width=704, height=1248, num_frames=121,
                      generator=torch.Generator("cuda").manual_seed(7), **more).frames[0]
        path = f"/tmp/{name}.mp4"
        export_to_video(frames, path, fps=24)
        out[name] = (time.time() - start, open(path, "rb").read())
        done.append(name)
        print(name, round(time.time() - start), "s, memory", round(torch.cuda.max_memory_allocated() / 1e9), "GB", flush=True)
    try:
        name = glob.glob(os.path.expanduser("~/.cache/huggingface/hub/models--hum-ma*/snapshots/*/*Q8_0*.gguf"))[0]
        slow = pipe.transformer
        pipe.transformer = WanTransformer3DModel.from_single_file(
            name, quantization_config=GGUFQuantizationConfig(compute_dtype=torch.bfloat16),
            config=WAN, subfolder="transformer", torch_dtype=torch.bfloat16)
        pipe.remove_all_hooks(); pipe.enable_model_cpu_offload()
        clip("turbo", num_inference_steps=4, guidance_scale=1.0)
        yield "turbo", out["turbo"]
        pipe.transformer = slow
    except Exception as error:
        print("turbo failed:", repr(error)[:600], flush=True)
        pipe.transformer = slow
    pipe.remove_all_hooks(); pipe.enable_model_cpu_offload()
    clip("wan", num_inference_steps=30, guidance_scale=5.0,
         negative_prompt="worst quality, blurry, jittery, distorted, deformed hands, extra limbs, static")
    yield "wan", out["wan"]

@app.local_entrypoint()
def main():
    here = "./"
    start = time.time()
    out = make.remote_gen(open(here + "local-pictures/fox.png", "rb").read(),
        "The fox cub kneads the bread with both paws, looks up and smiles, its tail swishes. Flour dust floats in the "
        "morning light. The camera slowly pushes in. 3D animated film.")
    for name, (seconds, data) in out:
        print(name, round(seconds), "s,", len(data) // 1000, "kB; since the start", round(time.time() - start), "s", flush=True)
        if data:
            open(f"{here}modal/{name}.mp4", "wb").write(data)
