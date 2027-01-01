"""What the paid services charged for one conversation, in rupees before tax.

List prices, checked on 1 January 2027. They change, so each can be set in .env: RECORDER_SPEECH_PRICE and RECORDER_LIVE_PRICE (₹ a minute),
RECORDER_READER_PRICE and RECORDER_ANALYZER_PRICE ("0.18,0.71": $ for a million tokens read, written) and RECORDER_USD_INR.
A model whose price is not known is counted without an amount; nothing is guessed.
"""
from __future__ import annotations

import os
from typing import Any

SPEECH = {'sarvam': 0.59}                              # Batch, with speakers, pay as you go. Billed by the second.
LIVE = {'sarvam': 0.49}                                # Short clips while the chat goes on, without speakers.
LIVE_DOLLARS = {'soniox': 0.12 / 60}                   # A live stream with speakers, by the minute it is open.
MODELS = {'openai.gpt-oss-120b-1:0': (0.18, 0.71)}     # Amazon Bedrock in Mumbai, standard.
TIERS = {'flex': 0.5, 'priority': 1.75}


def rupees(dollars: float) -> float:
    return dollars * float(os.environ.get('RECORDER_USD_INR') or 95)


class Meter:
    """Counts what a model read and wrote until `take` hands it over."""
    def __init__(self, provider: str, model: str, price: tuple[float, float] | None = None):
        self.provider, self.model, self.price = provider, model, price or MODELS.get(model)
        self._clear()

    def _clear(self) -> None:
        self.read = self.written = self.calls = 0
        self.dollars = 0.0
        self.tiers: set[str] = set()

    def add(self, read: int, written: int, tier: str = 'default') -> None:
        self.read, self.written, self.calls = self.read + read, self.written + written, self.calls + 1
        self.tiers.add(tier)
        if self.price:
            self.dollars += (read * self.price[0] + written * self.price[1]) / 1e6 * TIERS.get(tier, 1.0)

    def take(self, stage: str) -> dict[str, Any] | None:
        if not self.calls:
            return None
        row = {'stage': stage, 'provider': self.provider, 'model': self.model, 'input_tokens': self.read, 'output_tokens': self.written, 'calls': self.calls,
               'cost_inr': round(rupees(self.dollars), 4) if self.price else None}
        self._clear()
        return row


def taken(stage: str, *models: Any) -> list[dict[str, Any]]:
    """The rows of these models since the last time. A model that counts nothing (your own) has no row."""
    return [row for model in models if (meter := getattr(model, 'meter', None)) and (row := meter.take(stage))]


def speech(provider: str | None, model: str | None, seconds: Any, stage: str = 'speech') -> list[dict[str, Any]]:
    """The row of the speech service, or none when it was not paid for (your own GPU, or only silence). `stage`: "live" while the chat goes on."""
    if type(seconds) not in (int, float) or seconds <= 0:
        return []
    name = provider or ''
    if stage == 'live':
        price = float(os.environ.get('RECORDER_LIVE_PRICE') or 0) or LIVE.get(name) or (rupees(LIVE_DOLLARS[name]) if name in LIVE_DOLLARS else None)
    else:
        price = float(os.environ.get('RECORDER_SPEECH_PRICE') or 0) or SPEECH.get(name)
    return [{'stage': stage, 'provider': provider, 'model': model, 'seconds': round(seconds, 1), 'calls': 1, 'cost_inr': round(seconds / 60 * price, 4) if price else None}]
