#!/bin/sh
# Entrypoint of the `embeddings` container (CLAUDE.md §6, TASKS.md T0.5).
# 1. Starts the Ollama server.
# 2. When the model $EMBED_MODEL is not in the volume, it makes it from the GGUF file:
#    a. the local file /models/$EMBED_GGUF_FILE (host folder data/models), when it is there;
#    b. else the file that `ollama pull $EMBED_MODEL_SOURCE` downloads from Hugging Face.
#    Both give the same model, with the same parameters.
# The server loads the model on the first request, and unloads it after
# OLLAMA_KEEP_ALIVE with no requests.
set -eu

ollama serve &
server_pid=$!

# Send the stop signal on to the server, so that `docker compose stop` is quick.
trap 'kill -TERM "$server_pid" 2>/dev/null || true; wait "$server_pid" || true; exit 0' INT TERM

# Wait until the server answers.
until ollama list >/dev/null 2>&1; do
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo "entrypoint: ollama serve stopped before it was ready" >&2
    exit 1
  fi
  sleep 1
done

# voyage-4-nano has bidirectional attention: each input must fit in one batch,
# so num_batch must be equal to num_ctx (model card of MongoDB/voyage-4-nano-GGUF).
# 8192 tokens need about 1.3 GB of memory; the Hugging Face default (32768) needs about 6 GB.
num_ctx="${EMBED_NUM_CTX:-8192}"

# Makes $EMBED_MODEL from $1: a GGUF file path or a model name in the volume.
create_model() {
  printf 'FROM %s\nPARAMETER num_ctx %s\nPARAMETER num_batch %s\n' "$1" "$num_ctx" "$num_ctx" >/tmp/Modelfile
  ollama create "$EMBED_MODEL" -f /tmp/Modelfile
  rm -f /tmp/Modelfile
}

load_model() {
  gguf="/models/${EMBED_GGUF_FILE:-}"
  if [ -n "${EMBED_GGUF_FILE:-}" ] && [ -f "$gguf" ]; then
    if [ -n "${EMBED_GGUF_SHA256:-}" ]; then
      echo "entrypoint: checking the SHA-256 of $gguf"
      actual="$(sha256sum "$gguf" | cut -d ' ' -f 1)"
      if [ "$actual" != "$EMBED_GGUF_SHA256" ]; then
        echo "entrypoint: wrong SHA-256 for $gguf: $actual (expected $EMBED_GGUF_SHA256). Download the file again." >&2
        return 1
      fi
    fi
    echo "entrypoint: making $EMBED_MODEL from $gguf"
    create_model "$gguf"
  elif [ -n "${EMBED_MODEL_SOURCE:-}" ]; then
    echo "entrypoint: no local file $gguf, so pulling $EMBED_MODEL_SOURCE"
    ollama pull "$EMBED_MODEL_SOURCE"
    echo "entrypoint: making $EMBED_MODEL from $EMBED_MODEL_SOURCE"
    create_model "$EMBED_MODEL_SOURCE"
    # The new model keeps the file; this removes only the second name.
    ollama rm "$EMBED_MODEL_SOURCE"
  else
    echo "entrypoint: no local file $gguf and no EMBED_MODEL_SOURCE, so the model is missing" >&2
    return 1
  fi
}

if [ -z "${EMBED_MODEL:-}" ]; then
  echo "entrypoint: EMBED_MODEL is not set, so no model is loaded"
elif ollama show "$EMBED_MODEL" >/dev/null 2>&1; then
  echo "entrypoint: model $EMBED_MODEL is in the volume"
else
  # In the background, so that a stop signal does not wait for a download.
  # If it fails, the server keeps running and the health check shows "unhealthy".
  load_model &
  wait $! || echo "entrypoint: could not make $EMBED_MODEL" >&2
fi

wait "$server_pid"
