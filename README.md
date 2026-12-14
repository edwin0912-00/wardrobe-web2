# Wardrobe

Build a look from photos of a person and their clothes. Choose a **Fashion Shoot** style to photograph that look in five different ways.

[Open Wardrobe](https://site.madeforthisjob.com/) · [Open Studio](https://beta.madeforthisjob.com/) · [Browse shoot styles](#choose-a-shoot-style) · [Run locally](#run-locally)

<a href="https://presentation.madeforthisjob.com/2/media/shoot-1.png"><img width="19%" src="https://presentation.madeforthisjob.com/2/media/shoot-1.png" alt="A full-length walk through a field"></a><a href="https://presentation.madeforthisjob.com/2/media/shoot-2.png"><img width="19%" src="https://presentation.madeforthisjob.com/2/media/shoot-2.png" alt="Low angle against blue sky"></a><a href="https://presentation.madeforthisjob.com/2/media/shoot-3.png"><img width="19%" src="https://presentation.madeforthisjob.com/2/media/shoot-3.png" alt="Overhead view among daisies"></a><a href="https://presentation.madeforthisjob.com/2/media/shoot-4.png"><img width="19%" src="https://presentation.madeforthisjob.com/2/media/shoot-4.png" alt="Portrait framed by flowers"></a><a href="https://presentation.madeforthisjob.com/2/media/shoot-5.png"><img width="19%" src="https://presentation.madeforthisjob.com/2/media/shoot-5.png" alt="Close-up of the jacket and scarf"></a>

*Liza Luminous · [View the five photographs](https://presentation.madeforthisjob.com/2/#shoot).* The camera moves from grass level to overhead, then closes in on the face and the fabric. The hat, jacket and afternoon light tie the sequence together.

## Choose a shoot style

Open a saved look, select **Fashion Shoot**, preview a style and start the shoot. Each style sets the location, lighting, lens, colour, framing and pose direction together. Choose **Background** instead when you only need one image in a different setting.

<a href="beta/docs/qa/FASHION_SHOOT_STYLE_ATLAS_CONTACT_SHEET_01.webp"><img width="32%" src="beta/docs/qa/FASHION_SHOOT_STYLE_ATLAS_CONTACT_SHEET_01.webp" alt="Skylight, terracotta, window shadows, studio movement and dunes"></a><a href="beta/docs/qa/FASHION_SHOOT_STYLE_ATLAS_CONTACT_SHEET_02.webp"><img width="32%" src="beta/docs/qa/FASHION_SHOOT_STYLE_ATLAS_CONTACT_SHEET_02.webp" alt="Brick doorway, street, grey wall, ochre stage and amber shutters"></a><a href="beta/docs/qa/FASHION_SHOOT_STYLE_ATLAS_CONTACT_SHEET_03.webp"><img width="32%" src="beta/docs/qa/FASHION_SHOOT_STYLE_ATLAS_CONTACT_SHEET_03.webp" alt="Modernist architecture, sunlit field, woodland, monochrome rooftop and autumn park"></a>

*15 style previews from the [catalogue](beta/docs/qa/FASHION_SHOOT_STYLE_ATLAS_2026-07-30.html). Open any sheet to see its five styles at full size.*

| For this look | Choose | What changes |
| --- | --- | --- |
| Sharp shadows and a graphic silhouette | Terracotta Hardlight | Hard sunlight cuts across red walls and a tailored coat. |
| A candid street photograph | Overcast Street Stride | A walking pose, soft daylight and a street receding behind the subject. |
| A quiet interior portrait | Shutter Amber Interior | Narrow bands of warm light fall across a seated figure. |
| A sunlit outdoor campaign | Liza Luminous | Low angles, open sky and white fabric moving through tall grass. |

The [shoot contract](beta/src/web/editorial-shoot-contract.js) also supports Organic Contrast and Urban Monochrome. Studio shows the styles available on the current host.

[See the seven reference sheets behind Liza Luminous](https://presentation.madeforthisjob.com/2/#universe) · [How a reference shoot becomes a reusable style](beta/skills/artshoot-pipeline-style-creation/SKILL.md)

## The wardrobe and Studio

![Ivory fabric from the Wardrobe cinematic opening](b/assets/readme-cover.jpg)

Wardrobe ships as one repository with two connected experiences: a cinematic main site and Studio. Open Studio at `/studio/` on the main site's domain to share saved looks in the same browser. A separate Studio hostname has its own browser profile; both surfaces use the same engine and provider configuration.

## What you can do

- **Create a look:** Add a person photo and garment photos or descriptions to create and save an outfit look.
- **Direct a shoot:** Choose a style for an approved look and review the five photographs individually.
- **Make a video:** Create a reference-based Fashion Video from a saved look.
- **Try Live:** Continue a saved look in a real-time camera session when the provider is configured.
- **Manage in Studio:** Work with profiles, saved looks, catalogs, and generation tools in the engineering interface.

Provider availability and output quality depend on the host's credentials, permissions, source references, and review. See [provider routing](docs/PROVIDER-ROUTING.md) for current routes and limits.

## Run locally

You need Git, Python 3.10 or newer, and Node.js 22 or newer. Fashion Video also requires FFmpeg and ffprobe on the launcher's `PATH`. From a terminal:

```sh
git clone --filter=blob:none --single-branch --branch alpha https://github.com/edwin0912-00/wardrobe-web2.git
cd wardrobe-web2
./setup run
```

The setup command asks for private host and provider settings, then runs the whole-product verifier and starts both local experiences. It keeps configuration outside Git. The local UI can start without provider credentials, but any unconfigured generation feature remains unavailable. Stop the foreground processes with `Ctrl+C`.

Both servers print their actual loopback addresses (local URLs). Open those addresses in your browser; the default ports may already be occupied.

To check an existing private configuration without calling providers:

```sh
./setup --check
```

For a non-interactive evaluator run, use `./verify --run`. This installs the locked dependencies and media, runs the browser and two-process acceptance checks, then starts the product. Read [operator setup](docs/OPERATOR-SETUP.md) for configuration details and [the test system](docs/TEST-SYSTEM.md) for what each verification mode proves.

## Providers and private references

Image generation offers **Slow** and **Fast** per job. Slow uses the authorized Codex route first and a safe FAL Sunburst fallback; Fast sends directly to FAL Sunburst. Fashion Video uses FAL Seedance 2.0 or 2.5, semantic quality checks use OpenRouter, and Live uses FAL Lucy 2.5. These routes require host-side credentials and provider access. Keys and authorization stay out of the browser and repository. Codex image generation also needs the Codex CLI and an authorized dedicated profile. Video preparation and quality checks need FFmpeg and FFprobe on the host.

Fashion Video also needs the private original reference package that matches the checked-in manifest. A public clone does not include those originals. The complete per-route contract, setup fields, and privacy boundaries are in [provider routing](docs/PROVIDER-ROUTING.md) and the [video reference guide](docs/VIDEO-REFERENCE-PIPELINE.md).

[Nano Banana 2.1](docs/NANO-BANANA-2.1.md) is documented for the next image-model integration; it is not yet an available Wardrobe route.

## Repository map

- `b/`, root UI files — cinematic main experience.
- `beta/web/public/` — Studio interface.
- `beta/src/` — engine, conditioning, generation, shoots, video, Live, and QA.
- `adapters/` and `serve.py` — browser-to-engine bridge and media delivery.
- `docs/` — operator guides, provider contracts, architecture notes, and acceptance criteria.

The source repository does not include operator credentials, user uploads, generated media, databases, or private video references.

## For contributors

Use `alpha` as the current source line. Start with [the unified project and operations guide](docs/UNIFIED_PROJECT_MONOREPO_PLAN.md), then use the [documentation index](docs/README.md) to find focused guides. The canonical local acceptance command is:

```sh
./verify
```

A local PASS proves the checks listed in [the test-system guide](docs/TEST-SYSTEM.md); it does not prove paid provider quality or that a public deployment was updated. DNS, TLS, ingress, and persistent service management require separate host configuration. [Reviewer acceptance](docs/REVIEWER-ACCEPTANCE.md) explains the clean-checkout path.
