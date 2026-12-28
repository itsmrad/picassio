# Notices

Parts of Picassio made by others, where the licence asks us to say more than the package itself does.

- **libvips**, LGPL 3.0 or later. `sharp` (Apache 2.0) brings it as its own shared library, which
  `@huggingface/transformers` installs. We do not change it, and it can be replaced: install another
  `@img/sharp-libvips-*` package. Source: https://github.com/libvips/libvips and
  https://github.com/lovell/sharp-libvips
- **Whisper base** by OpenAI, Apache 2.0, in the ONNX format from `onnx-community/whisper-base_timestamped`
  on Hugging Face. It is not in this repository: a server downloads it when somebody first needs it.
- **Fonts**: their licences are in `packages/render/fonts/licenses/`.
