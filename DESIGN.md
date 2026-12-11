---
"name": "Snagly"
"description": "A compact media library for choosing formats and following real downloads."
colors:
  "bg": "#edf4f0"
  "surface": "#fff"
  "soft": "#f3f7f4"
  "ink": "#183b2f"
  "muted": "#50665b"
  "line": "#cedbd2"
  "accent": "#16664c"
  "on-accent": "#fff"
  "accent-soft": "#dcefe3"
  "header": "#123f32"
  "error": "#9e3027"
  "success": "#17613f"
  "preview": "#10251e"
  "focus": "#2e8063"
  "dark-bg": "#101e19"
  "dark-surface": "#182d24"
  "dark-soft": "#1e372c"
  "dark-ink": "#edf7ef"
  "dark-muted": "#b2c8b9"
  "dark-line": "#3c5647"
  "dark-accent": "#a2e2b4"
  "dark-on-accent": "#102c1b"
  "dark-accent-soft": "#294d37"
  "dark-header": "#173f2e"
  "dark-error": "#ffc0b5"
  "dark-success": "#a2e2b4"
  "dark-preview": "#0c1913"
  "dark-focus": "#a2e2b4"
  "header-ink": "#f1faf4"
  "header-muted": "#d0e5d8"
  "header-line": "#7b9a89"
  "header-hover": "#2a5942"
  "preview-ink": "#c9dfd1"
typography:
  headline:
    "fontFamily": "Manrope, Segoe UI, sans-serif"
    "fontSize": "1.5rem"
    "fontWeight": 700
    "lineHeight": 1.3
    "letterSpacing": "-0.025em"
  workspace-title:
    "fontFamily": "Manrope, Segoe UI, sans-serif"
    "fontSize": "1.45rem"
    "fontWeight": 700
    "lineHeight": 1.3
    "letterSpacing": "-0.015em"
  panel-title:
    "fontFamily": "Manrope, Segoe UI, sans-serif"
    "fontSize": "1.25rem"
    "fontWeight": 700
    "lineHeight": 1.3
    "letterSpacing": "-0.015em"
  media-title:
    "fontFamily": "Manrope, Segoe UI, sans-serif"
    "fontSize": "1.2rem"
    "fontWeight": 700
    "lineHeight": 1.3
    "letterSpacing": "-0.015em"
  body:
    "fontFamily": "Segoe UI, system-ui, sans-serif"
    "fontSize": "0.9375rem"
    "fontWeight": 400
    "lineHeight": 1.5
  label:
    "fontFamily": "Segoe UI, system-ui, sans-serif"
    "fontSize": "0.875rem"
    "fontWeight": 600
    "lineHeight": 1.5
  caption:
    "fontFamily": "Segoe UI, system-ui, sans-serif"
    "fontSize": "0.8125rem"
    "fontWeight": 400
    "lineHeight": 1.5
  metric-label:
    "fontFamily": "Segoe UI, system-ui, sans-serif"
    "fontSize": "0.6875rem"
    "fontWeight": 400
    "lineHeight": 1.5
  metric-value:
    "fontFamily": "Segoe UI, system-ui, sans-serif"
    "fontSize": "0.875rem"
    "fontWeight": 650
    "lineHeight": 1.5
rounded:
  "progress": "4px"
  "control": "9px"
  "surface": "14px"
  "header": "18px"
spacing:
  "6": "6px"
  "8": "8px"
  "9": "9px"
  "10": "10px"
  "12": "12px"
  "16": "16px"
  "18": "18px"
  "20": "20px"
  "22": "22px"
  "24": "24px"
  "28": "28px"
components:
  button-primary:
    "backgroundColor": "{colors.accent}"
    "textColor": "{colors.on-accent}"
    "rounded": "{rounded.control}"
    "padding": "10px 16px"
  button-primary-hover:
    "backgroundColor": "{colors.ink}"
    "textColor": "{colors.surface}"
  button-secondary:
    "backgroundColor": "transparent"
    "textColor": "{colors.ink}"
    "rounded": "{rounded.control}"
    "padding": "10px 16px"
  button-secondary-hover:
    "backgroundColor": "{colors.accent-soft}"
  format-select:
    "backgroundColor": "{colors.surface}"
    "textColor": "{colors.ink}"
    "rounded": "{rounded.control}"
    "padding": "12px"
    "width": "100%"
  media-card:
    "backgroundColor": "{colors.surface}"
    "textColor": "{colors.ink}"
    "rounded": "{rounded.surface}"
  preferences:
    "backgroundColor": "{colors.surface}"
    "textColor": "{colors.ink}"
    "rounded": "{rounded.surface}"
    "padding": "24px"
  header-navigation:
    "backgroundColor": "{colors.header}"
    "textColor": "{colors.header-ink}"
    "padding": "20px 24px"
---

# Design System: Snagly

## Overview

**Creative North Star: "The Green Media Library"**

A quiet media library: deep green framing, green-tinted neutral surfaces, visible source media, and compact native controls. This direction was chosen during implementation of the replacement interface; it is not presented as an explicit visual choice by the user.

The interface keeps media recognition, format choice, and real transfer state readable in a small extension popup or a dedicated window. Portuguese copy stays direct, headings use bundled Manrope, and native body typography keeps controls familiar without font network requests.

**Key Characteristics:**
- Deep green framing with complete light and dark semantic palettes.
- Media-led surfaces with native format controls and explicit recovery.
- Flat tonal depth, soft corners, and restrained optional motion.
- Readable numeric metrics with source estimates separated from confirmed final size.

## Colors

The primary green is grounded by softly green-tinted neutrals; dark mode reverses luminance while retaining the same semantic roles. Frontmatter values are normative and extracted from `entrypoints/popup/app.css`.

### Primary

- **Library Green** (`accent`, `on-accent`, `accent-soft`): actions, source identification, selected transfer steps, selection, and focus-related emphasis. The `dark-` equivalents provide the dark-mode palette.
- **Deep Green Header** (`header`): persistent brand framing; its dedicated ink, muted text, border, and hover colors keep header controls legible in both themes.

### Neutral

- **Library Paper** (`bg`): page canvas; **Clean Shelf** (`surface`): cards and fields; **Inset Shelf** (`soft`): progress track and setup code.
- **Forest Ink** (`ink`), **Quiet Ink** (`muted`), and **Shelf Edge** (`line`): hierarchy, support copy, and one-pixel boundaries. Each has a matching `dark-` token.
- **Preview Backdrop** (`preview`, `preview-ink`): contain real media and readable missing-preview feedback.
- **Error** and **Success**: explicit status roles, paired with state text. They do not introduce extra decorative accent families.
- **Focus**: the keyboard outline role, paired with its dark equivalent.

**The The Semantic Pair Rule.** Switch foregrounds and surfaces together using the matching theme tokens; the dark accent has its own on-accent foreground.

## Typography

**Display Font:** Manrope, with Segoe UI and sans-serif fallbacks. Two bundled WOFF2 subsets cover Latin and Latin Extended; there are no font network requests.
**Body Font:** Segoe UI, system-ui, sans-serif. Controls inherit this stack.

### Hierarchy

- **Headline:** brand heading, with compact negative tracking.
- **Workspace title:** introductory task heading; reduces to the media-title size below the narrow breakpoint.
- **Panel title:** preferences and empty-state headings.
- **Media title:** source title; wraps anywhere to protect narrow layouts.
- **Body / Label / Caption:** body text, strong format labels, and supporting instructions. The root is 16px; body uses the frontmatter body scale.
- **Metric label / Metric value:** compact progress captions and stronger values. Values use tabular numerals; unknown values remain explicit text rather than fabricated numbers.

**The The Local Heading Rule.** Use bundled Manrope for headings and the native Segoe UI stack for body copy and controls; do not add font network requests.

## Layout

The popup body is 600px wide with a 100vw maximum; dedicated windows use the available width. Main content is centered with a 1180px maximum including padding. Standard page padding is 24px, increasing to 28px from 740px and reducing to 16px below 520px. Cards use a 24px gap and 24px internal options padding, reduced to 20px on narrow screens.

At 740px and above, cards with media split into a preview column (1.05fr) and an options column (minimum 340px, 1fr). Preview content remains contained, with sticky placement inside its card. Missing-preview cards stay single-column instead of reserving an empty media column. Between 520px and 739px the two format fields sit side by side; below 520px they stack. Wide missing-preview cards also pair their fields.

Narrow headers wrap their actions into a second row. Refresh becomes a 44px icon button, footer content stacks, and the three transfer metrics become two columns with speed on its own row. The preferences panel is anchored below the header, capped at 540px and viewport width minus 32px. Supporting text wraps; recovery commands remain selectable.

## Elevation & Depth

**The The Tonal Depth Rule.** Separate content with surface tone and fine borders; the shipped interface has no box shadows.

The header, canvas, preview, cards, and inset code create depth through tone. Preferences use positioning and a fine border above the document, without shadow. Hover changes fill or border; active buttons shift down by 1px. Transitions are 160ms ease-out for controls and 180ms ease-out for transfer-step changes. Preferences reveal over 180ms with opacity and a 5px vertical offset. All these animations are gated by both the operating-system motion preference and the user's reduced-motion setting.

## Shapes

Surfaces use the surface radius, controls use the smaller control radius, and the header has rounded bottom corners only. Cards clip overflow to their silhouette. Boundaries are one-pixel semantic lines. Progress uses a slim 7px track with rounded ends. Inline stroke SVGs use currentColor; native select arrows and disclosure affordances remain recognizable.

## Components

### Buttons

Compact, clear controls with a minimum height of 44px. Primary actions use accent/on-accent, switching to ink/surface on hover; secondary actions stay transparent at rest and use accent-soft on hover. Disabled controls have 0.55 opacity and a not-allowed cursor. A 3px focus outline sits 3px outside the control.

### Cards / Containers

A bordered surface contains the actual source preview and its format options. Missing previews get a compact textual placeholder. Images use contain rather than crop, preserving recognition of the selected media. Empty-state guidance uses the same surface and border language with more internal space.

### Inputs / Fields

Native selects are full-width, at least 48px high, with a 12px inset, semantic background and border, and visible labels. Hover emphasizes the border. Selecting an available video or audio quality starts its download automatically; this behavior is explicitly user-confirmed. Checkbox options use the accent color and a connected text label.

### Navigation

The header exposes Downloads and a Preferences disclosure; it does not introduce a separate sidebar or tab bar. Header actions use light text and an outline on the deep green frame. The preferences disclosure supports outside-pointer dismissal and Escape with focus returned to its summary. Theme options are system/light/dark; motion options are system/reduced.

### Transfer Status

Four named stages?Consultar, Transferir, Processar, Salvar?use a fine rail whose current step has stronger color and text weight. A real progress element appears only when received bytes and a total exist. The metric row distinguishes received bytes, source totals, and the confirmed final file size. Estimated totals display an approximation mark and contextual explanation. Error text and setup/retry actions occupy the same status area; success uses a written completion message.

### Recovery Disclosure

Setup, delivery choices, and diagnostic detail remain in native disclosures near their relevant task. Recovery links are underlined, commands are selectable in an inset surface, and copy actions use the standard control shape. This keeps help available without replacing the format task.

## Do's and Don'ts

### Do:
- Do use semantic theme tokens for surfaces, text, status, and focus.
- Do keep quality selection as the immediate download trigger, with the action explained before selection.
- Do label source totals as estimates when appropriate and reserve confirmed final size for the delivered file.
- Do preserve visible keyboard focus, native controls, reduced motion, and wrapping at narrow widths.

### Don't:
- Don't invent resolutions, transfer totals, completion states, or recovery promises.
- Don't add remote font dependencies or replace bundled heading typography with a system display face.
- Don't encode progress or failure using color alone.
