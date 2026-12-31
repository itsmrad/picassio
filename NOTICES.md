# Notices

Parts of Picassio made by others, where the licence asks us to say more than the package itself does.

- **libvips**, LGPL 3.0 or later. `sharp` (Apache 2.0) brings it as its own shared library, which
  `@huggingface/transformers` installs. We do not change it, and it can be replaced: install another
  `@img/sharp-libvips-*` package. Source: https://github.com/libvips/libvips and
  https://github.com/lovell/sharp-libvips
- **Whisper base** by OpenAI, Apache 2.0, in the ONNX format from `onnx-community/whisper-base_timestamped`
  on Hugging Face. It is not in this repository: a server downloads it when somebody first needs it.
- **MODNet** by Zhanghan Ke and others, Apache 2.0, weights included, in the ONNX format from
  `Xenova/modnet` on Hugging Face. It finds people when a background is removed. It is not in this
  repository: a server downloads it when somebody first needs it. Source: https://github.com/ZHKKKe/MODNet
- **Guides for films** by iart.ai, MIT, changed a little for our renderer. They are in
  `apps/server/films/guide/copied/`, with their licence:
  - `short-form.md` from https://github.com/iart-ai/tiktok-video-skills (51e1a78c4b9d)
  - `ad.md` from https://github.com/iart-ai/ad-video-skills (b4375b43d573)
  - `text.md` from https://github.com/iart-ai/kinetic-typography-skills (d87bc83a5f14)
  - `chart.md` from https://github.com/iart-ai/data-animation-skills (49b0d47ab086)
- **HyperFrames**, Apache 2.0, **anime.js**, MIT, and **three.js**, MIT, are in the container image that
  `scripts/install-films` builds on the user's own computer. We leave out the editor of HyperFrames and the
  copies of GSAP inside it, because the licence of GSAP does not let us hand it on in a program like this one.
  **Mesa**, MIT, from Debian, draws what is in 3D there.
  Sources: https://github.com/heygen-com/hyperframes, https://github.com/juliangarnier/anime and
  https://github.com/mrdoob/three.js
  The player of HyperFrames (`@hyperframes/player`), Apache 2.0, is in the app and plays a draft.
- **Fonts**: their licences are in `packages/render/fonts/licenses/`.
