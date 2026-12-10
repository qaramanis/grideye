# syntax=docker/dockerfile:1
# Embeddings service: Ollama serves the local voyage-4-nano model (CLAUDE.md §6, TASKS.md T0.5).
# The voyage-4-nano GGUF needs Ollama 0.40.7 or newer (model card of MongoDB/voyage-4-nano-GGUF).
#
# Two targets (user request of 2026-12-10: less Docker storage):
# - `cpu` (the default, compose EMBED_TARGET): the same Ollama binary, its CPU libraries and the same
#   Ubuntu packages, without the GPU libraries, in one layer of about 0.3 GB. The upstream image is
#   about 6 GB on disk, and its GPU libraries (CUDA 12, CUDA 13, Jetson, the Vulkan drivers) are about
#   3 GB unpacked. Docker Desktop on a Mac has no NVIDIA GPU, so Ollama never loads them there.
# - `gpu`: the upstream image as it is, for a host with an NVIDIA GPU (EMBED_TARGET=gpu).
ARG OLLAMA_IMAGE=ollama/ollama:0.40.21

FROM ${OLLAMA_IMAGE} AS gpu
COPY --chmod=755 entrypoint.sh healthcheck.sh /usr/local/bin/
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]

# The upstream file system without the GPU parts. libopenblas0 and ca-certificates stay (the pull
# from Hugging Face needs the certificates).
FROM ${OLLAMA_IMAGE} AS cpu-files
RUN rm -rf /usr/lib/ollama/cuda_* /usr/lib/ollama/rocm* /usr/lib/ollama/vulkan* \
 && apt-get purge -y --auto-remove mesa-vulkan-drivers libvulkan1 \
 && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/cache/debconf/*-old /var/log/*
COPY --chmod=755 entrypoint.sh healthcheck.sh /usr/local/bin/

# One layer: the removed files are not in it (a removal in a layer above would not free them).
FROM scratch AS cpu
COPY --from=cpu-files / /
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    OLLAMA_HOST=0.0.0.0:11434
EXPOSE 11434
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
