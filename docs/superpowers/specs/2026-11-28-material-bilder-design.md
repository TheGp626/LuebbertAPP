# Pictures in "Material abhaken" (short design)

## Intent and why
Daniel did not know a "Lounge-Tisch" while ticking off material (Jenni's mail, 27.11.), so he wants to see the item's
picture right in the list. The pictures already exist: the Produkte catalog (110 products, each with at least one image).
Problem found 28.11.: order/plan item names rarely equal catalog names (9 of 56 item names match loosely, 3 exactly), so
automatic matching alone would show nothing for ~85% of rows and risk wrong pictures.

## Goals
- Each row in Material abhaken shows a small thumbnail when the item is linked to a product; tapping it opens the
  existing lightbox with all pictures of that product.
- Unlinked rows show a small "Bild" button: a sheet with a searchable product list (name + thumbnail, search field
  pre-filled with the item name); tapping a product links it.
- A link is saved once and then shown to everyone for every list with the same item name.
- An exact (normalized) name match with a product shows the thumbnail without any link being saved.
- A linked picture can be changed or removed from the same sheet.

## Non-goals
- No fuzzy or automatic guessing (a wrong picture is worse than none).
- No picture upload and no change to the Produkte catalog itself.
- No pictures in the PDF or mails.

## Anti-goals
- Ticking, quantities, notes or sync of the check list change in any way.
- A slow or failed picture load blocks the list (pictures are optional, the list renders first).

## Constraints
- Vanilla JS, bump `?v=` and `CACHE`; migration + rollback + check in `supabase/`, testing database first (live only on request).
- Linking needs a connection; without one the list works as today and shows cached thumbnails only.
- Product image URLs go through `produktSafeUrl` as in `js/produkte.js`.

## Approaches considered
- 1: automatic name match only. Rejected: ~85% of rows empty, wrong matches possible.
- 2: "Bild" button with search every time, no memory. Rejected: the same work is repeated for every list.
- 3 (chosen, by Patryk, 28.11.): button plus a stored link item name → product, shown to everyone afterwards.

## Design
- New table `material_pictures(item_name_norm text primary key, product_id uuid not null references products(id) on delete cascade, linked_by uuid default auth.uid(), linked_at timestamptz default now())`.
  `item_name_norm` = lower-cased, trimmed, inner whitespace collapsed (same rule in JS `mcNormName` and in a check).
- RLS: read for everyone who can read products; insert/update/delete for roles that can tick (not Gast, not Buchhaltung), via `app_role()` as in the other tables.
- `js/material.js`: when a list opens, load links and the products' first images once (cached for the session); `_mcRender` adds the thumbnail or the "Bild" button to each row; new sheet function for picking.
- Pure helpers (tested): `mcNormName(name)`, `mcPictureFor(item, links, products)` → product or null (link first, exact name match second).

## My calls (change if wrong)
- Anyone who can tick may link or unlink (Daniel himself); the sheet shows who linked it and when.
- The key is the item name, not the list, so one link serves all orders and plans.
- Thumbnails are 40 px, lazy-loaded; the first image of the product (lowest `sort_order`) is the thumbnail.

## Left to the builder
- Exact markup/CSS of the thumbnail and the sheet (reuse existing `mc-` and sheet styles).
- Whether the product list for the sheet comes from `fetchProdukte` or a lighter query.
