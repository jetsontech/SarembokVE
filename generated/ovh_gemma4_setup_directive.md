# Verify local Ollama model identity on OVH

The filename is retained for existing links. The old fallback instructions are withdrawn. They assigned a Gemma 4 name to Gemma 2 weights. Do not use those instructions or trust a model name alone.

## Verify installed models

Run these read-only commands on the Ollama host, using the same Ollama instance as the runtime.

```sh
ollama list
ollama show gemma2:2b
ollama show gemma4:26b
ollama show qwen2.5:3b
```

Compare architecture, parameter count and quantization. Inspect the FROM lines locally to check whether the two entries share the same underlying model blob.

```sh
ollama show --modelfile gemma2:2b | grep '^FROM '
ollama show --modelfile gemma4:26b | grep '^FROM '
```

Keep full paths and custom model instructions private. A matching full blob digest identifies shared base weights. Templates, adapters and runtime settings can still differ. Different manifest digests alone do not establish independent weights.

## Configure fallback

Use the verified native tag for each installed model. If the requested model is unavailable, report it as unavailable. Configure any alternative under its own identity and record the actual serving model in evaluation results. Never create a substitute under the missing model's name.

Before retiring an existing alias, check routing configuration, saved preferences and scheduled jobs for references. Test a synthetic request under the verified tag. Preserve the prior configuration for rollback. Do not count aliases as independent reasoning engines.
