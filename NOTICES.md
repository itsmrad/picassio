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
- **Fonts**: their licences are in `packages/render/fonts/licenses/`.

## Collage layouts and torn paper transition

https://github.com/vedantdhande04/matchcut-studio

MIT License

Copyright (c) MatchCut Studio contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
