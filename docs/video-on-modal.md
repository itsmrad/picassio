# Video with voice, on your own Modal account

[Modal](https://modal.com) rents out computers with a graphics card by the second, and gives every account
$30 a month for free. That is about 150 clips of 5 seconds, or twice as many made in a row. Each clip comes with voice and sound.

**Read the [licence of the model](https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2) first.** It is free
for companies that earn less than $10 million a year. It does not allow a product that competes with the
products of its maker, and it does not allow clips of real people without their consent.

## Set it up once

You need Python, and Picassio's code.

1. Make an account at Modal. In its settings, under **Usage**, set a budget that you do not want to pass.
2. In Picassio's folder:

   ```sh
   pip install modal
   modal setup
   modal deploy deploy/modal/video.py
   ```

   The first time takes about 15 minutes. At the end it shows an address such as
   `https://ana--picassio-video.us-east.modal.run`.
3. Make a token. It has two parts, `wk-…` and `ws-…`, and is shown only once:

   ```sh
   modal workspace proxy-tokens create --name picassio
   modal workspace proxy-tokens allow wk-… main
   ```

4. Put the token and the address together in one line. This is your key:

   ```
   https://wk-…:ws-…@ana--picassio-video.us-east.modal.run
   ```

5. In Picassio, open **Settings**, then **Your keys**, and add it for **Modal**. Or add it to `.env` as
   `MODAL_KEY`, for everyone who uses your server.

## Make a clip

Choose **LTX-2.3** when you make a video. Write what is said in quotes, and name the language:

```
A cartoon fox in a sunny forest looks at the camera and says in Hindi: "नमस्ते दोस्तों!" Birds sing.
```

It starts from words, or from a picture that you made or added. A clip is 2 to 10 seconds long, and takes 2 to 5 minutes.

You can also turn the sound off and lay a separate [voice](generate.md#voices), music and sounds under it.

## What it costs

Modal counts seconds: about $0.20 for a clip of 5 seconds. Up to three clips are made at the same time, each on a
computer of its own. A computer stops half a minute after its last clip, so a clip right after another costs about half.
While nothing is made, it costs nothing. If you set it up before 28 December 2026, run `modal deploy
deploy/modal/video.py` again: the older version makes one clip at a time.

When you press Stop, clips that wait for a computer are not made and cost nothing.

To remove it: `modal app stop picassio-video`.
