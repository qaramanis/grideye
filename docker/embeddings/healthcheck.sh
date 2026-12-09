#!/bin/sh
# Health check of the `embeddings` container.
# Healthy when the server answers and, if EMBED_MODEL is set, the model is in the volume.
# Neither command loads the model into memory, so the check does not stop the idle unload.
if [ -n "${EMBED_MODEL:-}" ]; then
  exec ollama show "$EMBED_MODEL" >/dev/null 2>&1
fi
exec ollama list >/dev/null 2>&1
