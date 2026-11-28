# Oscar Messenger Gemma model delivery

The model binary is intentionally not committed to Git and is not stored in an application database.

## Publish the model

Run the GitHub Actions workflow **Publish Gemma model to GitHub Release** manually:

1. Open Actions in this repository.
2. Select the workflow.
3. Choose the Oscar Messenger feature branch and run it.
4. The workflow downloads the official LiteRT Community web model, verifies its exact byte size and SHA-256, then uploads it to release tag `gemma-4-e2b-web-v1`.

Official source:
https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/blob/main/gemma-4-E2B-it-web.litertlm

Expected size: `2,008,432,640` bytes.
Expected SHA-256: `3a08e8d94e23b814ae5414469c370c503813949acb8ceaa17e4ebf8a35af35b5`.

## Browser delivery

The public GitHub Release asset is streamed through the small CORS-enabled Cloudflare Worker:

`https://oscar-gemma-model-proxy.menoskar42.workers.dev/gemma-4-E2B-it-web.litertlm`

The Worker forwards GET, HEAD, and byte-range requests to GitHub Releases, adds browser CORS headers, and streams the response body without buffering the multi-gigabyte model in Worker memory.

LiteRT-LM receives the Worker URL as its model source. The model inference runs in the user's browser via WebGPU. The first initialization transfers approximately 2.01 GB over the user's internet connection. The SDK streams model weights from the URL; do not promise that the browser never uses local temporary storage or that a later session will never transfer data again.

This is static model delivery only. No model weights or chat prompts are stored in PostgreSQL, Supabase, or Replit, and no inference runs on the Worker or Replit server.
