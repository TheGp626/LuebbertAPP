# Material Pictures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (Native was chosen for the previous plan; Patryk said "build it" without pausing). Steps use checkbox syntax.

**Goal:** Pictures next to the items in "Material abhaken": a stored link item name → product, shown to everyone, plus exact name matches.

**Architecture:** New table `material_pictures` (migration + rollback + check). Pure helpers `mcNormName` and `mcPictureFor` in `js/material.js`; the check sheet loads links and product images once per session, renders a thumbnail or a "Bild" button per row and opens a picking sheet.

**Tech Stack:** Vanilla JS PWA, Supabase (Postgres RLS), `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-28-material-bilder-design.md`

## Global Constraints
- Bump `?v=` of changed JS in `index.html` and `CACHE` in `sw.js`.
- Key = item name lower-cased, trimmed, inner whitespace collapsed (`item_name_norm`), same rule in JS and SQL.
- Table `public.material_pictures(item_name_norm text primary key, product_id uuid not null references public.products(id) on delete cascade, linked_by uuid references public.app_users(id) on delete set null default auth.uid(), linked_at timestamptz not null default now())`.
- RLS like `order_checks`: select for any authenticated role except Gast; insert/update/delete for roles `AL`, `PL`, `Admin`, `MA`; `product_id` must exist.
- Picture failures never block the list; no fuzzy matching; Product image URLs through `produktSafeUrl`.
- Migration goes to the testing project (`bdbjimmmksjyqmvopklk`) first; Patryk asked to make it work on `/testinglive/`, so after the tests pass it also goes to the live project (`jbrvghmkftvnkjmyoigv`).
- Work on `ccr-bc21f118-e8q1l3`, then merge into `redesign` and `tools/publish.sh` (Patryk asked for the merge).

## Review Focus
- Item names differing only by case or extra spaces must resolve to the same link.
- An item that is linked and also exactly matches another product shows the linked one.
- Offline or a failed picture query: the list renders without pictures and ticking still works.
- A linked product that was deleted (cascade) simply shows the "Bild" button again.
- A role without write rights (Gast, Buchhaltung) sees thumbnails but no "Bild" button.

---

### Task 1: Table, rollback, check
**Files:** Create `supabase/migrations/20261214_material_bilder.sql`, `supabase/rollback/20261214_material_bilder_rollback.sql`, `supabase/tests/material_bilder_check.sql`.
**Produces:** table `public.material_pictures` as above, RLS policies `rls_material_pictures_{select,insert,update,delete}`.
- [ ] Write the migration (table, `revoke all from public, anon`, grants to authenticated/service_role, RLS and the four policies; index on `product_id` and `linked_by`).
- [ ] Write the rollback (`drop table public.material_pictures`) and the check (inside a rolled-back transaction: insert a product and link; link survives; deleting the product removes the link; two names differing in case/spacing normalized by the caller are one key).
- [ ] Apply the migration to the testing project; run the check there inside a transaction that is rolled back; Expected: no assertion error.
- [ ] Commit `Material-Bilder: Tabelle`.

### Task 2: Pure helpers
**Files:** Modify `js/material.js`; test `tests/material.test.js`.
**Produces:** `mcNormName(name: string): string`; `mcPictureFor(item: {name}, links: {[norm]: productId}, products: [{id, name, images:[{image_url}]}]): product|null` (link first, then exact normalized product-name match, else null).
- [ ] Failing tests: `mcNormName('  Loungetisch   "Acryl" ')` equals `'loungetisch "acryl"'`; `mcPictureFor` returns the linked product; returns the exact-name product when no link; prefers the link when both exist; returns null for a name with no link and no exact match; ignores a link whose product is not in the list.
- [ ] Run, expect FAIL; implement both in `js/material.js`; run, expect PASS.
- [ ] Commit `Material-Bilder: Helfer`.

### Task 3: List, thumbnail and picking sheet
**Files:** Modify `js/material.js` (`openMaterialCheck`, `_mcRender`, new `_mcLoadPictures`, `mcPickPicture`, `mcLinkPicture`, `mcUnlinkPicture`), `css/` (the file that holds the `mc-` rules).
**Consumes:** `mcNormName`, `mcPictureFor`, `produktSafeUrl`, `openLightbox(mediaList, index)`, `pinSheetOpen(html)`, `closePinSheet()`, `_mcCanWrite()`.
- [ ] `_mcLoadPictures(): Promise<void>` loads `material_pictures` (`item_name_norm, product_id`) and `products(id, name, product_images(image_url, media_type, sort_order))` once per session into `_mcPics = { links, products }`; errors are caught and leave pictures off. Call it without awaiting from `openMaterialCheck`, then `_mcRender()` again when it resolves.
- [ ] `_mcRender`: per row, thumbnail (40 px, first image by `sort_order`, `loading="lazy"`, tap → `openLightbox`) when `mcPictureFor` finds a product, else a "Bild" text button (only when `_mcCanWrite()`).
- [ ] `mcPickPicture(idx)`: opens a sheet with a search field pre-filled with the item name and the product list (thumbnail + name); `mcLinkPicture(idx, productId)` upserts into `material_pictures` and re-renders; the sheet of a linked item offers "Entfernen" (`mcUnlinkPicture`) and shows who linked it and when.
- [ ] Verify with `node tools/ui-check.js Admin heute` style step that the page loads without errors and the helper tests pass; `tools/test.sh` green.
- [ ] Commit `Material-Bilder: Anzeige und Auswahl`.

### Task 4: Release
- [ ] Bump `?v=` for `js/material.js` and the CSS file in `index.html`, `CACHE` in `sw.js`; `tools/test.sh` green; `graphify update .`; commit and push.
- [ ] Apply the migration to the live project (it only adds a table); merge into `redesign`, push, `tools/publish.sh "Bilder in Material abhaken"`.
- [ ] Final review by a fresh reviewer (strongest model) against the spec; fix Critical/Important findings with a failing test first; publish again.
