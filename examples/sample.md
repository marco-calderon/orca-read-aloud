---
title: Read Aloud sample
---

# Read Aloud sample

This file shows what the **Read Aloud** view can do. Press a play button at the left of a block, or press Space. The voice reads to the end of the document.

## Lists

- Kokoro is the default voice. It runs on this computer.
- Cloud voices need an API key, e.g. OpenAI or Google.
  - A nested item is its own block.
- [The guide](https://github.com/marco-calderon/orca-read-aloud) is a link; https://example.com reads as link.

## A table

| Backend | Word timing |
| --- | --- |
| Kokoro | Estimated |
| ElevenLabs | Exact |

## Code and diagrams

```ts
const voice = 'af_heart'
speak(voice)
```

```mermaid
graph LR
  Text --> Voice --> Ears
```

Inline math such as $E = mc^2$ is read from its source. A display equation:

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

> A quote is read like any paragraph. Dr. Smith said so at 3.30 p.m. on the day.

![A small diagram of the audio path](diagram.png)
