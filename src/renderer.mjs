const ORBIT_HOME = [-0.96, 0.47];
const clampView = (value, low, high) => Math.min(high, Math.max(low, value));
const dotView = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossView = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unitView = (v) => {
  const magnitude = Math.hypot(...v);
  return v.map((value) => value / magnitude);
};

function viewMatrix(eye, center, up) {
  const back = unitView(eye.map((value, axis) => value - center[axis]));
  const right = unitView(crossView(up, back));
  const rise = crossView(back, right);
  return [
    right[0], rise[0], back[0], 0, right[1], rise[1], back[1], 0,
    right[2], rise[2], back[2], 0, -dotView(right, eye), -dotView(rise, eye), -dotView(back, eye), 1,
  ];
}

function projectView(fov, ratio, near, far, span) {
  const range = 1 / (near - far);
  if (span) {
    return [
      1 / (span * ratio), 0, 0, 0, 0, 1 / span, 0, 0,
      0, 0, 2 * range, 0, 0, 0, (far + near) * range, 1,
    ];
  }
  const focal = 1 / Math.tan(fov / 2);
  return [
    focal / ratio, 0, 0, 0, 0, focal, 0, 0,
    0, 0, (far + near) * range, -1, 0, 0, 2 * far * near * range, 0,
  ];
}

function multiplyView(a, b) {
  const result = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      result[column * 4 + row] = a[row] * b[column * 4]
        + a[row + 4] * b[column * 4 + 1]
        + a[row + 8] * b[column * 4 + 2]
        + a[row + 12] * b[column * 4 + 3];
    }
  }
  return result;
}

function stageCamera(bounds, ratio, view, azimuth, elevation, zoom) {
  const size = bounds.max.map((value, axis) => value - bounds.min[axis]);
  const center = bounds.max.map((value, axis) => (value + bounds.min[axis]) / 2);
  const fov = 33 * Math.PI / 180;
  const halfTangent = Math.tan(fov / 2);
  const reach = Math.hypot(...size) / 2;
  const facing = [
    Math.cos(azimuth) * Math.cos(elevation),
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
  ];
  const lockedDirections = { side: [0, -1, 0], front: [1, 0, 0], top: [0, 0, 1] };
  const direction = lockedDirections[view] || facing;
  const orthographicWidth = view === 'front' ? size[1] : size[0];
  const orthographicHeight = view === 'top' ? size[1] : size[2];
  const span = lockedDirections[view]
    ? Math.max(orthographicWidth / ratio, orthographicHeight) * 0.66 * zoom
    : 0;
  const distance = (reach / (halfTangent * Math.min(ratio, 1.32)) * 1.25
    + (span ? reach : 8)) * zoom;
  const eye = center.map((value, axis) => value + direction[axis] * distance);
  const up = view === 'top' ? [0, 1, 0] : [0, 0, 1];
  return {
    eye, size, matrix: multiplyView(projectView(fov, ratio, 0.6, 3500, span), viewMatrix(eye, center, up)),
  };
}

function setupStageGL(gl) {
  const vertex = `
    attribute vec3 position, normal, color;
    uniform mat4 matrix;
    uniform float pass;
    varying vec3 world, surfaceNormal, tint;
    void main() {
      world = position;
      surfaceNormal = normal;
      tint = color;
      gl_Position = matrix * vec4(position, 1.0);
    }`;
  const fragment = `
    precision mediump float;
    uniform float pass, extent, spacing;
    uniform vec3 eye, size;
    varying vec3 world, surfaceNormal, tint;
    void main() {
      if (pass < 0.5) {
        vec3 n = normalize(surfaceNormal);
        vec3 key = normalize(vec3(0.45, -0.56, 0.88));
        vec3 fill = normalize(vec3(-0.22, 0.8, 0.46));
        float lambert = max(dot(n, key), 0.0);
        float soft = max(dot(n, fill), 0.0);
        vec3 halfDir = normalize(key + normalize(eye - world));
        float specular = pow(max(dot(n, halfDir), 0.0), 30.0) * .18;
        float bounce = smoothstep(0.0, size.z * .6, world.z);
        vec3 lit = tint * (vec3(.49, .51, .55) + lambert * vec3(.64, .60, .54)
          + soft * vec3(.13, .15, .19) + bounce * .07);
        gl_FragColor = vec4(min(lit + specular, 1.0), 1.0);
      } else {
        vec2 square = abs(fract(world.xy / spacing - .5) - .5) * spacing;
        vec2 major = abs(fract(world.xy / (spacing * 5.0) - .5) - .5) * spacing * 5.0;
        float grid = 1.0 - smoothstep(.08, .31, min(square.x, square.y));
        float bold = 1.0 - smoothstep(.1, .4, min(major.x, major.y));
        float fade = 1.0 - smoothstep(extent * .37, extent, length(world.xy));
        vec2 foot = max(abs(world.xy - vec2(-size.x * .006, size.y * .035))
          - size.xy * vec2(.445, .36), vec2(0.0)) / (size.xy * vec2(.095, .36));
        float shadow = .36 * exp(-dot(foot, foot) * 2.0);
        float lines = (1.0 - shadow) * fade * (grid * .15 + bold * .12);
        float opacity = lines + shadow;
        vec3 gridColor = vec3(.54, .62, .76);
        gl_FragColor = vec4(gridColor * (lines / max(opacity, .001)), opacity);
      }
    }`;
  function shader(kind, source) {
    const handle = gl.createShader(kind);
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(handle));
    }
    return handle;
  }

  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  gl.useProgram(program);
  const attribute = Object.fromEntries(['position', 'normal', 'color']
    .map((name) => [name, gl.getAttribLocation(program, name)]));
  const uniform = Object.fromEntries(['matrix', 'eye', 'size', 'pass', 'extent', 'spacing']
    .map((name) => [name, gl.getUniformLocation(program, name)]));
  const buffers = Object.fromEntries(['position', 'normal', 'color', 'ground']
    .map((name) => [name, gl.createBuffer()]));

  function upload(buffer, data, mode) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, mode);
  }

  function bind(location, buffer) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
  }

  let vertexCount = 0;
  let extent = 0;
  return {
    uploadMesh(mesh) {
      upload(buffers.position, mesh.positions, gl.STATIC_DRAW);
      upload(buffers.normal, mesh.normals, gl.STATIC_DRAW);
      upload(buffers.color, mesh.colors, gl.STATIC_DRAW);
      vertexCount = mesh.positions.length / 3;
      extent = (mesh.bounds.max[0] - mesh.bounds.min[0]) * 1.6;
      upload(buffers.ground, new Float32Array([
        -extent, -extent, -.12, extent, -extent, -.12, extent, extent, -.12,
        -extent, -extent, -.12, extent, extent, -.12, -extent, extent, -.12,
      ]), gl.STATIC_DRAW);
    },
    draw(camera, width, height, view) {
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(uniform.matrix, false, camera.matrix);
      gl.uniform3fv(uniform.eye, camera.eye);
      gl.uniform3fv(uniform.size, camera.size);

      if (view !== 'side' && view !== 'front') {
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1f(uniform.pass, 1);
        gl.uniform1f(uniform.extent, extent);
        gl.uniform1f(uniform.spacing, camera.size[0] < 105 ? 5 : 10);
        gl.disableVertexAttribArray(attribute.normal);
        gl.disableVertexAttribArray(attribute.color);
        bind(attribute.position, buffers.ground);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.disable(gl.BLEND);
      }

      gl.enable(gl.DEPTH_TEST);
      gl.uniform1f(uniform.pass, 0);
      bind(attribute.position, buffers.position);
      bind(attribute.normal, buffers.normal);
      bind(attribute.color, buffers.color);
      gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
    },
  };
}

function setupStage2D(context) {
  let mesh;
  return {
    uploadMesh(value) {
      mesh = value;
    },
    draw(camera, width, height) {
      context.clearRect(0, 0, width, height);
      const matrix = camera.matrix;
      const { positions, normals, colors } = mesh;
      const light = unitView([0.45, -0.56, 0.88]);
      const faces = [];
      for (let offset = 0; offset < positions.length; offset += 9) {
        const x = positions[offset];
        const y = positions[offset + 1];
        const z = positions[offset + 2];
        const facing = normals[offset] * (camera.eye[0] - x)
          + normals[offset + 1] * (camera.eye[1] - y)
          + normals[offset + 2] * (camera.eye[2] - z);
        if (facing <= 0) continue;
        const points = [];
        let depth = 0;
        for (let vertex = 0; vertex < 9; vertex += 3) {
          const px = positions[offset + vertex];
          const py = positions[offset + vertex + 1];
          const pz = positions[offset + vertex + 2];
          const w = matrix[3] * px + matrix[7] * py + matrix[11] * pz + matrix[15];
          const u = matrix[0] * px + matrix[4] * py + matrix[8] * pz + matrix[12];
          const v = matrix[1] * px + matrix[5] * py + matrix[9] * pz + matrix[13];
          depth += (matrix[2] * px + matrix[6] * py + matrix[10] * pz + matrix[14]) / w;
          points.push([(u / w + 1) * width / 2, (1 - v / w) * height / 2]);
        }
        const lit = 0.51 + 0.61 * Math.max(0, normals[offset] * light[0]
          + normals[offset + 1] * light[1] + normals[offset + 2] * light[2]);
        const rgb = Array.from(colors.subarray(offset, offset + 3), (c) => Math.min(255, Math.round(c * lit * 255)));
        faces.push({ points, depth, shade: `rgb(${rgb.join(',')})` });
      }
      faces.sort((a, b) => b.depth - a.depth);
      for (const { points, shade } of faces) {
        context.beginPath();
        context.moveTo(...points[0]);
        context.lineTo(...points[1]);
        context.lineTo(...points[2]);
        context.closePath();
        context.fillStyle = shade;
        context.strokeStyle = shade;
        context.lineWidth = 0.55;
        context.fill();
        context.stroke();
      }
    },
  };
}

export function createStage(canvas, onViewChange) {
  let backend;
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  if (gl) {
    backend = setupStageGL(gl);
  } else {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not open a drawing context.');
    backend = setupStage2D(context);
  }

  let mesh;
  let view = 'perspective';
  let [azimuth, elevation] = ORBIT_HOME;
  let zoom = 1;
  let queued = false;
  const pointers = new Map();

  function render() {
    queued = false;
    if (!mesh || !canvas.clientWidth || !canvas.clientHeight) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(canvas.clientWidth * density);
    const height = Math.round(canvas.clientHeight * density);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    backend.draw(stageCamera(mesh.bounds, width / height, view, azimuth, elevation, zoom), width, height, view);
  }

  function requestDraw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(render);
  }

  function setView(nextView) {
    view = nextView;
    [azimuth, elevation] = ORBIT_HOME;
    zoom = 1;
    onViewChange(view);
    requestDraw();
  }

  function orbit(horizontal, vertical) {
    if (view !== 'perspective') {
      [azimuth, elevation] = {
        side: [-Math.PI / 2, 0.02], front: [0, 0.02], top: [-Math.PI / 2, 1.47],
      }[view];
      view = 'perspective';
      onViewChange(view);
    }
    azimuth -= horizontal;
    elevation = clampView(elevation + vertical, -.30, 1.47);
    requestDraw();
  }

  function zoomBy(multiplier) {
    zoom = clampView(zoom * multiplier, .62, 2.5);
    requestDraw();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('is-orbiting');
  });
  canvas.addEventListener('pointermove', (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const current = [event.clientX, event.clientY];
    if (pointers.size === 2) {
      const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1];
      const before = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
      const after = Math.hypot(current[0] - other[0], current[1] - other[1]);
      if (Math.min(before, after) > 10) zoomBy(before / after);
    } else {
      orbit((current[0] - previous[0]) * .009, (current[1] - previous[1]) * .009);
    }
    pointers.set(event.pointerId, current);
  });
  for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(eventName, (event) => {
      pointers.delete(event.pointerId);
      if (pointers.size === 0) canvas.classList.remove('is-orbiting');
    });
  }
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 14 : 1);
    zoomBy(Math.exp(clampView(delta, -120, 120) * .0025));
  }, { passive: false });
  canvas.addEventListener('keydown', (event) => {
    const turns = {
      ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, .12], ArrowDown: [0, -.12],
    };
    if (Object.hasOwn(turns, event.key)) orbit(...turns[event.key]);
    else if (event.key === '+' || event.key === '=') zoomBy(.89);
    else if (event.key === '-') zoomBy(1.12);
    else if (event.key === 'Home') setView('perspective');
    else return;
    event.preventDefault();
  });

  const observer = new ResizeObserver(requestDraw);
  observer.observe(canvas);
  return {
    setMesh(value) {
      mesh = value;
      backend.uploadMesh(mesh);
      requestDraw();
    },
    setView,
  };
}
