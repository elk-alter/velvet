// The build supplies the exact shader literals of the installed engine.
declare const VERTEX: string, FRAGMENT: string
function preload() {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
  })
  if (!gl) return
  const program = gl.createProgram()
  if (!program) return
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)
    if (!shader) return
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  gl.getProgramParameter(program, gl.LINK_STATUS)
  gl.deleteProgram(program)
}
try {
  preload()
} finally {
  self.postMessage('ready')
}
export {}
