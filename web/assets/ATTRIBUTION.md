# RART AR — Asset Attribution & Licensing

All bundled audio, PBR architectural textures, and architectural signage fonts in `assets/` use permissive, open, royalty-free licenses compatible with GPL-3.0-or-later distribution.

---

## 1. Dry Audio Tracks (`assets/audio/`)

| File | Work & Performer | Source | License |
|---|---|---|---|
| `string_quartet_beethoven_op18_no6.flac` | *Ludwig van Beethoven — String Quartet No. 6 in B-flat major, Op. 18 No. 6: I. Allegro con brio* (performed by **Musopen String Quartet**, 90 s excerpt, 48 kHz 16-bit FLAC level 12, `-16 LUFS`) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Beethoven_-_String_Quartet_No._6_in_B_flat_major,_Op._18_No._6_-_I._Allegro_con_brio_(Musopen_String_Quartet).flac) / Musopen | **Public Domain (CC0 / PDM 1.0)** |
| `pop_rock_protofunk.flac` | *"Protofunk"* by **Kevin MacLeod** (`incompetech.com`, 90 s excerpt, 48 kHz 16-bit FLAC level 12, `-16 LUFS`) | [Incompetech](https://incompetech.com/music/royalty-free/music.html) | **CC BY 4.0** (`https://creativecommons.org/licenses/by/4.0/`) |

---

## 2. Architectural & Acoustic PBR Textures (`assets/textures/pbr/`)

All scanned PBR texture maps (`albedo.jpg`, `normal.jpg`, `arm.jpg` — 1K resolution) are sourced from **[Poly Haven](https://polyhaven.com/textures)** under the **CC0 1.0 Universal (Public Domain Dedication)** license:

| RART Material Slot | Poly Haven Asset | Architectural Role | License |
|---|---|---|---|
| `parquet` | `wood_floor` | Concert hall European oak stage flooring | CC0 1.0 |
| `wood_slats` | `dark_paneled_wood` | Dark walnut architectural acoustic wall paneling | CC0 1.0 |
| `brick` | `ribbed_concrete_wall` | Fluted architectural acoustic stone/concrete side walls | CC0 1.0 |
| `concrete` | `brushed_concrete_03` | Fair-faced brushed architectural concrete | CC0 1.0 |
| `velvet_seating` | `velour_velvet` | Concert hall velour velvet seating (burgundy tint) | CC0 1.0 |
| `acoustic_panels` | `white_plaster_02` | Overhead acoustic plaster reflectors & canopies | CC0 1.0 |

*(Note: `linoleum` / curved auditorium floor tiers use a seamless isotropic procedural terrazzo shader to avoid grid-tile distortion on curved geometry.)*

---

## 3. Architectural Signage Fonts (`assets/fonts/`)

Used to render the left-wall room identification supergraphic and right-wall benchmark/ISO-standard plaque (`assets/textures/wall_left_signage.png`, `assets/textures/wall_right_signage.png`):

| Font | Designer / Foundry | Source | License |
|---|---|---|---|
| **Cormorant Garamond** (`CormorantGaramond.ttf`) | Christian Thalmann (Catharsis Fonts) | [Google Fonts](https://github.com/google/fonts/tree/main/ofl/cormorantgaramond) | **SIL Open Font License 1.1** (`CormorantGaramond_OFL.txt`) |
| **Space Grotesk** (`SpaceGrotesk.ttf`) | Florian Karsten | [Google Fonts](https://github.com/google/fonts/tree/main/ofl/spacegrotesk) | **SIL Open Font License 1.1** (`SpaceGrotesk_OFL.txt`) |

---

## 4. Acoustic Benchmark & Loudspeaker Directivity Data

- **Room Geometry & Acoustics (`CR4 Auditorium`)**: [BRAS — Benchmark for Room Acoustical Simulation](https://depositonce.tu-berlin.de/items/c330570e-1884-49d0-9438-1b218e5435f8) (RWTH Aachen University & TU Berlin, measured according to **ISO 3382-1:2009**).
- **Loudspeaker Directivity (`assets/speakers/`)**:
  - `jbl_l100_classic_mkii`: CTA-2034 Spinorama data (Erin's Audio Corner / Spinorama.org).
  - `jbl_4367`: CTA-2034 Spinorama data (Spinorama.org).
  - `jbl_vtx_a8_b18_array`: 6× VTX A8 line array + 2× VTX B18 subwoofer directional synthesis based on JBL Professional published specifications.
