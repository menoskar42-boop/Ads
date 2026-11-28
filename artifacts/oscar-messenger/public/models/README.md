# Oscar Messenger model files

Place the web-optimized Gemma model file in this directory before building/deploying Oscar Messenger:

- Required filename: `gemma-4-E2B-it-web.litertlm`
- Expected size: 2,008,432,640 bytes (about 2.01 GB)
- Official source: https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it-web.litertlm
- Expected SHA-256: `3a08e8d94e23b814ae5414469c370c503813949acb8ceaa17e4ebf8a35af35b5`

The model binary is intentionally not committed to Git because of its size. Upload/copy it to this directory in the Oscar Messenger deployment workspace. Expo's web export copies files from `public/` into `dist-web/`, and the app loads it from:

`/oscar-messenger/models/gemma-4-E2B-it-web.litertlm`

The standalone static server streams this large file from disk and supports HTTP byte ranges. This model is a static file, not a database record. Do not put it in PostgreSQL, Supabase, or application database migrations.
