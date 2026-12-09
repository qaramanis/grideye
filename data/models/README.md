# Local model files

The `embeddings` container reads this folder (read only) as `/models` (see `compose.yaml`).
Model files are large, so git ignores them (`*.gguf`).
To keep the file in a different folder, set `EMBED_MODELS_DIR` in `.env` to that folder.

## voyage-4-nano (`voyage-4-nano:q8_0@1024`)

| | |
|---|---|
| Download | <https://huggingface.co/MongoDB/voyage-4-nano-GGUF/resolve/main/voyage-4-nano-Q8_0.gguf> |
| File | `voyage-4-nano-Q8_0.gguf`, put it in this folder |
| Size | 374,128,832 bytes |
| SHA-256 | `c6ed6cc898d50ae1a4492809affadc6c0d023f8ac05c07a37abe20c563152560` |
| Licence | Apache 2.0 ([model card](https://huggingface.co/MongoDB/voyage-4-nano-GGUF)) |
| Needs | Ollama 0.40.7 or newer (the image uses 0.40.21) |

```sh
curl -L -o data/models/voyage-4-nano-Q8_0.gguf \
  https://huggingface.co/MongoDB/voyage-4-nano-GGUF/resolve/main/voyage-4-nano-Q8_0.gguf
shasum -a 256 data/models/voyage-4-nano-Q8_0.gguf
```

On its first start, the container makes the Ollama model `voyage-4-nano:q8_0` (`EMBED_MODEL`) from this file
and keeps it in the `ollama-models` volume. When the file is not here, the container pulls the same file from
Hugging Face (`EMBED_MODEL_SOURCE`). After that, you can delete the file from this folder.

Use only the files of `MongoDB/voyage-4-nano-GGUF`. Older community GGUF conversions load without errors,
but their vectors are not in the voyage-4 vector space (model card).
