# Work project card expansion — local verification

Date: 2026-11-21

final result: blocked

## Implemented scope

The existing Hecai card layout now renders all six work groups in their original order: 3, 5, 3, 4, 5 and 2 cards (22 total). The title-only Lefagou reference has a pending card without a detail button. Static project-owned images are used in the list; existing GIFs remain on details. The two Yseop covers were extracted from existing local GIFs. Confidential risk projects are labelled “保密项目，不提供启动”.

Local D1 backup and content export: `D:/project-demos/showcase-all-20261121/`.

## Completed checks

- 115 automated tests passed, including four-language card counts, ordering, a single batched static-media query, pending references, foreign work associations, draft protection and cross-project media filtering.
- Worker and demo-gateway dry-run builds passed without publishing.
- Authenticated live HTTP checks passed for all four languages: 22 cards per language, 21 detail buttons, all 84 detail return paths, all list media, and anonymous login redirection.
- Compared the local database with the backup: original titles, summaries, bodies and GIF associations are preserved; Hecai translations are unchanged.
- Source retains the existing responsive breakpoint for stacked image/text layout and wraps long titles, tags and status text.

## Blocked visual checks

The selected in-app browser repeatedly failed before navigation with a browser control timeout (`Emulation.setFocusEmulationEnabled`). Its new tab remained at `about:blank`. A visible preview attempt also failed. No current desktop or 390px screenshot was captured, no authenticated browser tab was retained, and rendered overflow/typography checks are not claimed as passed. HTTP and build checks do not replace visual acceptance.

The local development server was restarted after an expired Wrangler temporary bundle prevented responses. It now serves `http://127.0.0.1:8788/zh/experiences/` successfully. Browser visual acceptance remains required before considering the full delivery verified. No push or deployment was performed.
