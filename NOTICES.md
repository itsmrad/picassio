# Notices

Parts of Picassio made by others, where the licence asks us to say more than the package itself does.

- **libvips**, LGPL 3.0 or later. `sharp` (Apache 2.0) brings it as its own shared library, which
  `@huggingface/transformers` installs. We do not change it, and it can be replaced: install another
  `@img/sharp-libvips-*` package. Source: https://github.com/libvips/libvips and
  https://github.com/lovell/sharp-libvips
- **Whisper base** by OpenAI, Apache 2.0, in the ONNX format from `onnx-community/whisper-base_timestamped`
  on Hugging Face. It is not in this repository: a server downloads it when somebody first needs it.
- **Phonon** by Gradium, Apache 2.0 (the program, `phonon-tts` on npm: MIT or Apache 2.0): the model
  `gradium/phonon-31m-en` and the voices from `gradium/phonon-voices` on Hugging Face speak the free
  voices. It builds on Pocket TTS and the Mimi codec by Kyutai, CC BY 4.0: https://github.com/kyutai-labs.
  They are not in this repository: a server downloads them when somebody first needs them. The makers say that
  every voice is synthetic, and none a recording of a real person:
  https://huggingface.co/gradium/phonon-31m-en/discussions/5
- **wav2vec 2.0 base 960h** by Facebook AI (Meta), Apache 2.0, in the ONNX format from
  `Xenova/wav2vec2-base-960h` on Hugging Face. It hears when each word of a free voice is said. It is not in this
  repository: a server downloads it when somebody first needs it.
- **MODNet** by Zhanghan Ke and others, Apache 2.0, weights included, in the ONNX format from
  `Xenova/modnet` on Hugging Face. It finds people when a background is removed. It is not in this
  repository: a server downloads it when somebody first needs it. Source: https://github.com/ZHKKKe/MODNet
- **Rules for system calls** in `deploy/seccomp.json`: those of Docker, from the Moby project, Apache 2.0, with
  three calls added at the end. Source: https://github.com/moby/profiles
- **Fonts**: their licences are in `packages/render/fonts/licenses/`.
- **Recorded sounds** of the scenes, in `apps/server/foley/`: CC0 or public domain. Where each is from and who
  recorded it is in `apps/server/foley/SOURCES.md`.
