# Layerline

Layerline turns a 3D car mesh into a layered sculpture you can 3D print. Set the car length, layer count, and how far the car sits into the base, then preview the result before exporting.

![Layerline previewing a layered Porsche 911 sculpture in dark mode](docs/screenshots/layerline-preview.png)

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
3. Set **Car length**, **Target layers**, and **Sink into base** under **Print setup**. Check the overall **Print size**, which includes the base.
4. Set **Base color** and **Car color**, then choose an export format.

Import supports files up to 32 MB with up to 500,000 triangles. Start with a mesh of the car itself. An existing stand or surrounding geometry will be sliced along with the car.

![Layerline showing an imported car mesh and the print setup controls](docs/screenshots/layerline-import.png)

## Export for printing

Every fin is solid from its outline down to the base. This fills gaps beneath raised details such as spoilers so the fins print from the plate upward.

- **Export 3MF** for two colors in Bambu Studio. Add the file to your plate, expand the model under **Objects**, and check that **Base** and **Car** use different filaments. Match those filaments to the spools loaded in your AMS.
- **Export STL** for one fused mesh containing the car and base. The STL has no color assignments.

## Build from source

The repository includes a ready-to-run `index.html`. After editing the source, run `node scripts/build.mjs` from the repository root to regenerate it.

Run `node --test` to check that the example fins start on the base for both export formats.

## Example mesh credits

The bundled meshes were prepared for Layerline and are adapted under the [Creative Commons Attribution 4.0 International license](https://creativecommons.org/licenses/by/4.0/).

| Example | Original mesh creator | Source |
| --- | --- | --- |
| 1975 Porsche 911 Turbo (930) | Karol Miklas (Lionsharp Studios) | [Original mesh](https://sketchfab.com/3d-models/free-1975-porsche-911-930-turbo-8568d9d14a994b9cae59499f0dbed21e) |
| 1988 BMW M3 (E30) | Martin Trafas | [Original mesh](https://sketchfab.com/3d-models/free-bmw-m3-e30-ac3c7013434e403e8faff87948caf422) |
| 1991 Honda Civic (EG6) | rifdanzz | [Original mesh](https://sketchfab.com/3d-models/1991-honda-civic-eg6-f81da34570b145deb463fa091604d251) |
| 2024 Tesla Model 3 (Highland) | RBLXSupercars (brandonleong28) | [Original mesh](https://sketchfab.com/3d-models/2024-tesla-model-3-fd22be415215453693d67e33aa7812d0) |

Layerline repackages the meshes and applies scaling, cross-section slicing, and base generation. Keep the corresponding credit and license with shared example exports.
