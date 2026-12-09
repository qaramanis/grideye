# Embeddings service: Ollama serves the local voyage-4-nano model (CLAUDE.md §6, TASKS.md T0.5).
# The voyage-4-nano GGUF needs Ollama 0.40.7 or newer (model card of MongoDB/voyage-4-nano-GGUF).
FROM ollama/ollama:0.40.21

COPY --chmod=755 entrypoint.sh healthcheck.sh /usr/local/bin/

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
