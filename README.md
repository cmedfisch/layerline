# Layerline

Layerline turns a 3D car mesh into a sculpture you can 3D print. Choose divided layers or a solid relief, size the car, and add raised lettering to the base.

![Layerline previewing a 1/43 Porsche 911 solid relief with raised lettering](docs/screenshots/layerline-relief.png)

## Run it

Open [Layerline in your browser](https://cmedfisch.github.io/layerline/). Imported meshes stay on your device.

For offline use, open [index.html](index.html) on GitHub, click **Download raw file**, and open the saved file in a current browser. The self-contained app can import, preview, and export offline.

If you prefer a local URL, clone the repository and start a local server with Python 3.

```sh
git clone https://github.com/cmedfisch/layerline.git
cd layerline
python3 -m http.server 8000 --bind 127.0.0.1
```

Open the app at [http://127.0.0.1:8000](http://127.0.0.1:8000).

## Make a sculpture

1. Choose **Import a car mesh** and open an STL, OBJ, or uncompressed GLB. You can also start with any of the four built-in examples.
2. Review the preview and use **Mesh orientation** if the imported car needs to be turned or flipped.
3. Choose **Divided layers** for individual fins or **Solid relief** for a continuous model. Use **Sink into base** to set how much of the car is visible above the plate.
4. Set **Car scale** to 1/12, 1/18, 1/24, 1/32, 1/33, 1/43, 1/64, 1/87, or a custom length. Examples start with the manufacturer's full-size length. For an imported car, enter its real bumper-to-bumper length in millimeters. Check **Print size** for the full dimensions including the base and compare it to your printer's build plate.
5. Enter up to 24 characters in **Base text** for raised lettering along the near edge. The letters use the car color. Short labels work best on smaller prints.
6. Set **Base color** and **Car color**, then choose an export format.

Import supports files up to 32 MB with up to 500,000 triangles. Start with a mesh of the car itself. An existing stand or surrounding geometry will be included in the sculpture.

![Layerline showing divided layers on an imported BMW mesh](docs/screenshots/layerline-import.png)

## Export for printing

Both styles build upward from the plate. The sculpture fills the space under details such as spoilers so these features have material beneath them.

- **Export 3MF** for two colors in Bambu Studio. Add the file to your plate, expand the model under **Objects**, and check that **Base** and **Car** use different filaments. Match those filaments to the spools loaded in your AMS.
- **Export STL** for one fused mesh containing the car and base. The STL has no color assignments.

## Build from source

The repository includes a ready-to-run `index.html`. After editing the source, run `node scripts/build.mjs` from the repository root to regenerate it.

Run `node --test` to check the mesh geometry for both export formats.

## Example mesh credits

The bundled meshes were prepared for Layerline and are adapted under the [Creative Commons Attribution 4.0 International license](https://creativecommons.org/licenses/by/4.0/).

| Example | Original mesh creator | Mesh source | Full-size length |
| --- | --- | --- | --- |
| 1975 Porsche 911 Turbo (930) | Karol Miklas (Lionsharp Studios) | [Original mesh](https://sketchfab.com/3d-models/free-1975-porsche-911-930-turbo-8568d9d14a994b9cae59499f0dbed21e) | [4,291 mm](https://porschecarshistory.com/wp-content/old/brochures/42/930%201975_EN.pdf#page=1) |
| 1988 BMW M3 (E30) | Martin Trafas | [Original mesh](https://sketchfab.com/3d-models/free-bmw-m3-e30-ac3c7013434e403e8faff87948caf422) | [4,345 mm](https://autocatalogarchive.com/wp-content/uploads/2016/07/BMW-M-Range-1988.pdf#page=30) |
| 1991 Honda Civic (EG6) | rifdanzz | [Original mesh](https://sketchfab.com/3d-models/1991-honda-civic-eg6-f81da34570b145deb463fa091604d251) | [4,070 mm](https://www.honda.co.jp/factbook/auto/CIVIC/19920700/cv20-044.html) |
| 2024 Tesla Model 3 (Highland) | RBLXSupercars (brandonleong28) | [Original mesh](https://sketchfab.com/3d-models/2024-tesla-model-3-fd22be415215453693d67e33aa7812d0) | [4,720 mm](https://www.tesla.com/ownersmanual/model3/en_us/GUID-56562137-FC31-4110-A13C-9A9FC6657BF0.html) |

Layerline repackages the meshes and applies scaling, sculpture generation, and a base. Keep the corresponding credit and license with shared example exports.
