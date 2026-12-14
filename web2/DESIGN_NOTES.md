# Design Notes — web2 (Longshot Arena)

Conventions for keeping the web app visually consistent. Follow these when adding or changing UI.
Source of truth for tokens and component styles: [`app/style.css`](app/style.css).

## Brand & voice

- Product name: **Longshot Arena**.
- Tone: confident, short, numeric. Headlines are punchy ("Six picks. One shot. Real prizes.").
- Value props to keep repeating: 6 picks per day, USDC prize pool, on-chain resolution, **Free forever**.

## Color

Single accent, everything else neutral. Never introduce a second accent hue.

| Token | Value | Use |
| --- | --- | --- |
| `--accent` | `#14f195` (Solana green) | Primary actions, highlights, glow |
| `--accent-deep` | `#08a86b` | Accent text/links on light bg, gradients |
| `--accent-ink` | `#04140c` | Text/icon color placed **on** the accent |
| `--accent-soft` | green @ ~12% | Tinted fills, focustate rings, inline `code` |
| `--text` / `--text-2` / `--muted` | near-black→gray (inverted in dark) | Body copy hierarchy |

Rules:

- Primary buttons and key highlights use `--accent`; secondary surfaces are neutral (black/white + grays).
- On the accent fill always use `--accent-ink` for contrast. Never place white text on `--accent`.
- Accent-colored **text** must use `--accent-deep` in light mode and `--accent` in dark mode (see `.eyebrow`, `.icon-link`).
- Status colors: errors are the only non-accent hue (`#f87171`), used via `.status-error`.

## Theme (light/dark)

- The active theme is the `data-theme="light|dark"` attribute on `<html>`, persisted to `localStorage` under the key `theme`.
- **Dark is the default.** `<html>` ships with `data-theme="dark"`, and the inline script in [`app/layout.tsx`](app/layout.tsx) only overrides it when the visitor previously chose a theme (runs pre-paint → no flash).
- Add theme-specific rules as `html[data-theme="dark"] ...`; keep the base (`:root`) as the light values.
- Never hardcode colors in components — always reference tokens so both themes work.

## Typography

- One family via `--font` (Inter, then system fallbacks); `--mono` for addresses/hashes.
- `h1` is a fluid display style (`clamp(40px → 78px)`, `letter-spacing: -0.045em`). Use it once per page.
- Section headings use `h2`. Keep leads to ~54ch (`.lede`).
- The green gradient word in the hero uses the `.glow` span.

## Layout

- `.shell` (column: topbar → content → footer) wraps every page; the topbar is sticky and contains the brand + `ThemeToggle`.
- `.content` centers content to `--maxw` (1080px) with fluid padding. Pages render inside it — do **not** render your own `<main>`.
- `.panel-narrow` (520px) constrains single-purpose onboarding cards.

## Components

- **Button** — [`components/button.tsx`](components/button.tsx). Always use it for actions.
  - `variant`: `primary` (accent) · `secondary` (outlined) · `ghost`.
  - `loading` shows a `.spinner`, sets `aria-busy`, and **disables the button** — pass it for any async action so users can't double-submit, and use `loadingText` to say what's happening ("Creating wallet…", "Signing…").
  - `full` makes it fill its container.
- **Status** — `.status` with `.status-ok` / `.status-error` for inline feedback; add `role="status"`.
- **Card** — `.card` (+ `.stack` for vertical rhythm inside).
- **Field** — `.field` > `label` + `.input` (+ `.hint`). Use `.field-row` to pair an input with a button.
- **Pill** — `.pill` with a `.dot` for small state badges (e.g. "Signed in").
- **Balance / wallet** — `.wallet-row`, `.stat-block`, `.balance-value` + `.balance-symbol`, `.addr` for addresses.

## Generative art (hero)

- The hero visual is **image-free**: blurred gradient `.orb`s + rotating `.rings` (SVG) + `.core` + `.grain`, all in `app/style.css`. Prefer extending this over adding raster assets.
- It is tuned per theme: base rules are tuned for light mode, `html[data-theme="dark"]` overrides deepen the shadow layer and brighten the glow. Test any change in **both** themes.
- Keep animations transform/opacity only and ensure `prefers-reduced-motion` still disables them (already handled globally).

## Motion

- Transitions are short (≈160–180ms) and limited to `transform`, `background`, `border-color`, `opacity`.
- Respect `@media (prefers-reduced-motion: reduce)`.

## Responsive

- Breakpoints: **860px** (hero collapses, art moves above copy) and **520px** (topbar shrinks, `.field-row` stacks, balance text shrinks).
- Build mobile-first and check the 520px and 860px widths for anything new.

## Backend touchpoint

- Wallet balance: `GET /api/balance?address=<wallet>` → normalized token balance (`app/api/balance/route.ts`, `lib/solana.ts`). The token mint/decimals come from env (`SOLANA_USDC_MINT`, `SOLANA_USDC_DECIMALS`) — USDC uses 6 decimals, so base units are divided by `1e6`.

## Do / Don't

- **Do** use tokens, the shared `Button`, and existing utility classes.
- **Do** test every visual change in both light and dark, and at mobile widths.
- **Don't** hardcode colors, add new accent hues, add raster images, or render a nested `<main>`.
- **Don't** ship an async action without a `loading` state.
