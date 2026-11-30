---
name: gguf-moe-budget
description: Compute how a GGUF MoE model's weights split between GPU-resident (attention/embed/output/shared-expert) and CPU-offloadable (routed MoE experts, the -cmoe/-ncmoe target) bytes, across one or more quants. Use before sizing a llama-server config for a MoE model on a VRAM-constrained box — answers "how much VRAM do I actually need at this quant" and "how much RAM would -cmoe cost me".
argument-hint: "<gguf-path-or-glob> [more paths...]"
version: 1.0.0
allowed-tools: [Bash, Read]
---

# /gguf-moe-budget — MoE Weight Split Sizer

THE SURVEYOR. You tell it a GGUF (or several quants of the same model), it tells you
exactly how many bytes land on the GPU and how many would land on CPU RAM if you
offload experts with `-cmoe`/`-ncmoe`.

## Arguments

One or more paths to `.gguf` files — typically several quants of the same MoE model,
so you can compare footprints before picking one. `$ARGUMENTS` is split on whitespace;
each token not starting with `-` is treated as a path (glob-expand if it contains `*`).

## Why this exists

llama.cpp's `-ngl 99` puts everything on GPU. `-cmoe`/`-ncmoe N` instead keeps the
routed MoE expert tensors (`*_exps` in the tensor names — `ffn_gate_exps`,
`ffn_up_exps`, `ffn_down_exps`) in host RAM and only the rest (attention, embeddings,
output head, any shared/always-on expert) GPU-resident. For a 256-expert MoE, the
`_exps` tensors are typically ~85-90% of the file — so the GPU-resident footprint is
almost quant-independent (dominated by the small non-MoE part), while total RAM need
for full CPU offload tracks the file size almost 1:1.

**Known pitfall (confirmed 2026-10-07, aid/R9700, Qwen3.6-35B-A3B):** CPU-offloaded
MoE experts are RAM-bandwidth bound. Moving experts to CPU to free VRAM for a bigger KV
cache measured a **16x decode slowdown** (105 t/s → 6.4 t/s) on a 6-core Ryzen 5 5500.
Treat `-cmoe`/`-ncmoe` as a last resort when the model genuinely does not fit any other
way — not a default lever for "more context room." Always benchmark a full-GPU
(`-ngl 99`, no `-cmoe`) config first; only reach for CPU-MoE-offload if that measurably
doesn't fit, and re-bench afterward to confirm the tradeoff was worth it.

## Instructions

1. Locate a `gguf-py` checkout to import `GGUFReader` from. Check the current working
   directory and any llama.cpp checkout under it for a `gguf-py/` directory
   (`find . -maxdepth 2 -iname gguf-py`), or check `/home/vgvm/src/3rd/llama.cpp/gguf-py`
   as the fleet's standard checkout. If none found, `pip show gguf` / `python3 -c
   "import gguf"` may already have it installed system-wide.

2. For each GGUF path given, run:

   ```python
   import sys
   sys.path.insert(0, "<gguf-py-dir>")   # only needed if not already importable
   from gguf import GGUFReader
   r = GGUFReader("<path>")
   moe = 0
   other = 0
   max_layer_idx_seen = {}
   for t in r.tensors:
       # Unsloth Qwen3.6/MTP-family GGUFs sometimes carry one extra, unused layer
       # index beyond the model's real block_count (a speculative-decoding head the
       # base model ignores) — skip it so totals aren't inflated. Confirm the real
       # block_count first via the arch's `*.block_count` metadata field and skip any
       # blk.N. where N >= block_count.
       if "_exps" in t.name:
           moe += t.n_bytes
       else:
           other += t.n_bytes
   print(f"MoE expert tensors (CPU-offloadable): {moe/1e9:.2f} GB")
   print(f"Non-MoE tensors (always GPU-resident): {other/1e9:.2f} GB")
   print(f"Total: {(moe+other)/1e9:.2f} GB")
   ```

   Before trusting the split, read the arch's `block_count` field from
   `r.fields` (e.g. `qwen35moe.block_count`) and exclude any `blk.N.` tensor where
   `N >= block_count` from both buckets — some Unsloth repacks carry one extra unused
   layer (confirmed on Qwen3.6-35B-A3B: `blk.40.*` with `block_count=40`, i.e. layers
   are 0-indexed 0..39 and layer 40 is a dead speculative-decoding head).

3. Report a table: one row per quant file, columns `MoE(CPU) GB` / `nonMoE(GPU) GB` /
   `Total GB`. Point out that the non-MoE column should be roughly constant across
   quants of the same model (if it isn't, something about the quant recipe treats
   attention/embed tensors differently — worth a second look, not a bug assumption).

4. Translate into a VRAM budget for the actual decision at hand:
   - **Full GPU (`-ngl 99`, no `-cmoe`):** VRAM needed ≈ Total(quant) + KV cache for the
     target context/parallel count + ~0.5-1.5GB compute-buffer overhead. KV cache size
     is architecture-dependent — don't assume naive GQA math (`n_head_kv * head_dim * 2
     * n_layer * bytes_per_elem * n_ctx`); some architectures (anything MLA/latent-style)
     cache far less per token. Measure empirically (load it, read actual VRAM used)
     rather than trusting the formula if the architecture is unfamiliar.
   - **CPU-MoE-offload (`-cmoe`):** VRAM needed ≈ nonMoE(quant) + KV cache + overhead;
     RAM needed ≈ MoE(quant) resident. Only worth it if full-GPU genuinely doesn't fit
     AND you've accepted the RAM-bandwidth speed hit above.

## Rules

- Never assume the `_exps` naming convention is universal — grep a few tensor names
  from an unfamiliar architecture first (`r.tensors[i].name` for a sample) to confirm
  MoE expert tensors are named that way before trusting the split.
- Always check for and exclude dead/unused extra-layer tensors using `block_count`,
  not by eyeballing "the last blk.N looks weird."
- Report byte splits as a comparison table across quants, not a single number — the
  whole point is picking between options.
- Flag the CPU-MoE-offload speed risk every time it comes up as an option, don't just
  silently recommend it because it "fits."

## Tone

Numbers first, recommendation second. State the measured/computed split plainly, then
translate it into the actual GPU-vs-CPU decision — don't bury the number in prose.
