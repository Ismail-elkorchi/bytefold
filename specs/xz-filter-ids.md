# XZ Filter IDs (Extended BCJ)

This file captures BCJ filter ID assignments that are documented outside the
XZ file format specification. It is a concise, local reference to avoid
overloading a single spec source.

Reference: XZ Utils
[`liblzma/api/lzma/filter.h`](https://github.com/tukaani-project/xz/blob/master/src/liblzma/api/lzma/filter.h)
(SPDX-License-Identifier: 0BSD).

| Filter ID | Name   | Notes |
| --- | --- | --- |
| `0x0A` | ARM64 BCJ | 4-byte properties, alignment 4 |
| `0x0B` | RISC-V BCJ | 4-byte properties, alignment 2 |
