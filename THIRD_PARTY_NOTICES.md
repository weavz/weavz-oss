# Third-party notices

The following upstream notices are retained for Activepieces and QuickJS. Exact dependency, asset and redistribution coverage for this candidate is under review. Other third-party software remains governed by its applicable upstream terms.

## Activepieces Community Edition

Selected embedded integration definitions are adapted from Activepieces
Community Edition. Separately, Weavz uses published Activepieces framework,
shared, and community-piece packages through their public APIs. See [source provenance](docs/PROVENANCE.md) for how to trace the inputs and for outstanding review scope.

- Source: <https://github.com/activepieces/activepieces>
- Upstream scope: `packages/pieces/community/`, `packages/pieces/common/`,
  `packages/pieces/framework/`, and `packages/shared/`
- Excluded upstream scope: `packages/ee/` and
  `packages/server/api/src/app/ee`
- License: MIT
- Copyright: Copyright (c) 2020-2024 Activepieces Inc.

No Activepieces enterprise-edition path is included in this distribution. The
following upstream notice and MIT terms apply to the incorporated and adapted
Community Edition portions. The upstream license used for the mapped revisions
has SHA-256
`d490fc48488c4f5a721d354f0a5cce0972c7e3de768ac3e0c5851c3de79f3c9b`.

> Copyright (c) 2020-2024 Activepieces Inc.
>
> Portions of this software are licensed as follows:
>
> * All content that resides under the "packages/ee/" and
>   "packages/server/api/src/app/ee" directory of this repository, if that
>   directory exists, is licensed under the license defined in
>   packages/ee/LICENSE
> * All third party components incorporated into the Activepieces Inc Software
>   are licensed under the original license provided by the owner of the
>   applicable component.
> * Content outside of the above mentioned directories or restrictions above
>   is available under the "MIT Expat" license as defined below.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in
> all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## QuickJS and quickjs-emscripten

Weavz installs `quickjs-emscripten` from npm. Two copies of its release-sync
WebAssembly binary are also tracked in the repository:
`api/src/lib/engine/quickjs-release-sync.wasm` and
`packages/core/src/engine/quickjs-release-sync.wasm`. Both match
`package/dist/emscripten-module.wasm` from the integrity-verified
`@jitl/quickjs-wasmfile-release-sync@0.31.0` tarball, byte for byte.
The [complete combined MIT license](licenses/quickjs-emscripten-0.31.0.txt)
from that tarball accompanies the copies. Installed or runtime distributions
may also contain the variants listed below.

All listed packages are version `0.31.0`, use the MIT License, come from
<https://github.com/justjake/quickjs-emscripten>, and map to git commit
`235f6da2fd4f7354fa4765fde4aea880d2a4aef5`. They embed QuickJS
`2024-02-14+36911f0d` from the original
[QuickJS repository](https://github.com/bellard/quickjs), upstream commit
[`36911f0d3ab1a4c190a4d5cbe7c2db225a455389`](https://github.com/bellard/quickjs/commit/36911f0d3ab1a4c190a4d5cbe7c2db225a455389),
vendored into quickjs-emscripten on 2024-06-15.

| Package | npm integrity |
| --- | --- |
| `quickjs-emscripten` | `sha512-K7Yt78aRPLjPcqv3fIuLW1jW3pvwO21B9pmFOolsjM/57ZhdVXBr51GqJpalgBlkPu9foAvhEAuuQPnvIGvLvQ==` |
| `quickjs-emscripten-core` | `sha512-oQz8p0SiKDBc1TC7ZBK2fr0GoSHZKA0jZIeXxsnCyCs4y32FStzCW4d1h6E1sE0uHDMbGITbk2zhNaytaoJwXQ==` |
| `@jitl/quickjs-ffi-types` | `sha512-1yrgvXlmXH2oNj3eFTrkwacGJbmM0crwipA3ohCrjv52gBeDaD7PsTvFYinlAnqU8iPME3LGP437yk05a2oejw==` |
| `@jitl/quickjs-wasmfile-release-sync` | `sha512-hYduecOByj9AsAfsJhZh5nA6exokmuFC8cls39+lYmTCGY51bgjJJJwReEu7Ff7vBWaQCL6TeDdVlnp2WYz0jw==` |
| `@jitl/quickjs-wasmfile-release-asyncify` | `sha512-uz0BbQYTxNsFkvkurd7vk2dOg57ElTBLCuvNtRl4rgrtbC++NIndD5qv2+AXb6yXDD3Uy1O2PCwmoaH0eXgEOg==` |
| `@jitl/quickjs-wasmfile-debug-sync` | `sha512-8XvloaaWBONqcHXYs5tWOjdhQVxzULilIfB2hvZfS6S+fI4m2+lFiwQy7xeP8ExHmiZ7D8gZGChNkdLgjGfknw==` |
| `@jitl/quickjs-wasmfile-debug-asyncify` | `sha512-YkdzQdr1uaftFhgEnTRjTTZHk2SFZdpWO7XhOmRVbi6CEVsH9g5oNF8Ta1q3OuSJHRwwT8YsuR1YzEiEIJEk6w==` |

`release-sync` is the runtime default, while npm installs all four variants.

| Installed WASM | Bytes | SHA-256 |
| --- | ---: | --- |
| release-sync | 518,880 | `0c031dd404df00f2d1ed9491a6590d014e88a50424996e5fd70feff1c931c045` |
| release-asyncify | 1,070,863 | `98d27ff5e8babbca4b28a7b9242f554cd51e758498d90b00638a4b1b36b6f463` |
| debug-sync | 6,623,524 | `e30eba5aa71614669e7289ca36b6cb0d134d600f360b626e168dd242a72e4096` |
| debug-asyncify | 1,561,299 | `51c64cf51aebdc32042e28d7612bf7780c2ddc0ce5edec189f6c8bc6e91b3921` |

Required copyright notices:

- quickjs-emscripten copyright (c) 2019-2024 Jake Teton-Landis
- QuickJS copyright (c) 2017-2021 Fabrice Bellard
- QuickJS copyright (c) 2017-2021 Charlie Gordon

The following MIT terms apply to quickjs-emscripten and QuickJS:

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in
> all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

The complete combined MIT license distributed by each
`@jitl/quickjs-wasmfile-*` package must remain in the package directory and be
reproduced in any distributed third-party-license bundle. All four combined
license files are byte-identical with SHA-256
`446a69ae534aa8612d8b16d3bfc670c5a5050597dca3ce9820441a60d5d04fbb`.

