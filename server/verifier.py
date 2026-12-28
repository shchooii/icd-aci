"""Local ACI Qwen3-4B LoRA scorer. No decoding or network inference."""

import json
import os
import sys
from pathlib import Path

THRESHOLD = 0.20
SCORE_SYSTEM = ("Decide whether the target ICD code should be assigned to the complete clinical note. "
                "Use the note's clinical context, including negation, uncertainty, history and subject. "
                "Answer exactly Yes or No. Do not provide reasoning or any other text.")


class ContextOverflow(ValueError):
    """The full note and code do not fit the verifier's context."""


def score_messages(note, code, title):
    return [{"role": "system", "content": SCORE_SYSTEM},
            {"role": "user", "content":
             "Target ICD system: ICD10CM\nTarget code: " + code + "\nOfficial description: " + title
             + "\n\nComplete clinical note:\n" + note}]


def normalize(code):
    return code.strip().replace(".", "").upper()


def title_map(catalog, nodes_path=""):
    """Use only unambiguous official titles. A local nodes.jsonl can extend the demo list."""
    titles = {normalize(code): (code, title) for code, title in catalog.items()}
    if nodes_path:
        with open(nodes_path, encoding="utf-8") as f:
            for line in f:
                row = json.loads(line)
                if not row.get("code") or not row.get("title"):
                    continue
                key = normalize(row["code"])
                target = (row["code"], row["title"])
                if titles.setdefault(key, target) != target:
                    titles[key] = None
    return {key: value for key, value in titles.items() if value is not None}


class AciVerifier:
    """Load once and score sequentially in the demo server's single worker."""

    def __init__(self, catalog):
        base = os.environ.get("ICD_DEMO_VERIFIER_BASE", "").strip()
        adapter = os.environ.get("ICD_DEMO_VERIFIER_ADAPTER", "").strip()
        if not base or not adapter or not Path(base).is_dir() or not Path(adapter).is_dir():
            raise ValueError("Missing verifier model directory")
        self.device = os.environ.get("ICD_DEMO_VERIFIER_DEVICE", "").strip() or "cpu"
        self.titles = title_map(catalog, os.environ.get("ICD_DEMO_VERIFIER_TITLES", "").strip())
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer
        deps = os.environ.get("ICD_DEMO_VERIFIER_DEPS", "").strip()
        if deps and deps not in sys.path:
            sys.path.append(deps)
        from peft import PeftModel

        self.torch = torch
        self.tokenizer = AutoTokenizer.from_pretrained(base, local_files_only=True, trust_remote_code=False)
        self.yes, = self.tokenizer.encode("Yes", add_special_tokens=False)
        self.no, = self.tokenizer.encode("No", add_special_tokens=False)
        if self.yes == self.no:
            raise ValueError("Expected distinct single-token verbalizers")
        model = AutoModelForCausalLM.from_pretrained(
            base, dtype=torch.bfloat16, attn_implementation="sdpa", device_map={"": self.device},
            local_files_only=True, trust_remote_code=False)
        self.model = PeftModel.from_pretrained(model, adapter, is_trainable=False,
                                               local_files_only=True).eval().get_base_model()
        active_layers = sum(hasattr(layer, "lora_A") and not layer.disable_adapters
                            and "default" in layer.active_adapters for layer in self.model.model.modules())
        if active_layers != 144:
            raise ValueError("Unexpected ACI verifier adapter layout")

    def score(self, note, code):
        target = self.titles.get(normalize(code))
        if target is None:
            return None
        ids = self.tokenizer.apply_chat_template(
            score_messages(note, *target), tokenize=True, add_generation_prompt=True,
            enable_thinking=False, return_dict=False)
        if len(ids) > self.model.config.max_position_embeddings:
            raise ContextOverflow()
        torch = self.torch
        with torch.inference_mode():
            x = torch.tensor([ids], device=self.device, dtype=torch.long)
            hidden = self.model.model(input_ids=x, attention_mask=torch.ones_like(x),
                                      use_cache=False, return_dict=True).last_hidden_state
            logits = self.model.lm_head(hidden[:, -1:, :]).float()[0, 0]
            return torch.sigmoid(logits[self.yes] - logits[self.no]).item()
