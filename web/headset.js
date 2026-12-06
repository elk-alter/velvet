'use strict';

(() => {
 const video = document.querySelector('video');
 const format = document.getElementById('format');
 const enter = document.getElementById('immersive');
 const status = document.getElementById('status');
 const fullscreen = document.getElementById('fullscreen');
 const params = new URLSearchParams(location.search);
 const id = params.get('id');
 if (!/^[1-9]\d{0,18}$/.test(id || '')) {
  status.textContent = '播放地址无效，请返回片库重新选择影片。';
  fullscreen.disabled = true;
  return;
 }
 video.src = '/media/' + id;
 if ([...format.options].some(item => item.value === params.get('mode'))) format.value = params.get('mode');
 const back = document.getElementById('back');
 if (document.referrer.startsWith(location.origin + '/') && history.length > 1) {
  back.onclick = event => { event.preventDefault(); history.back(); };
 }
 let session = null;
 let supported = false;
 const setStatus = message => {status.textContent = message;};
 const unavailable = '当前浏览器没有开放沉浸播放。可以全屏观看，或从 PICO 文件管理打开网络视频。';
 async function checkSupport() {
  try {supported = Boolean(window.isSecureContext && await navigator.xr?.isSessionSupported('immersive-vr'));}
  catch {supported = false;}
  enter.disabled = !supported;
  if (!video.error) setStatus(supported ? '请选择片源格式。进入 VR 后，扳机可暂停或继续，握键可退出。' : unavailable);
 }
 checkSupport();
 fullscreen.onclick = () => {
  video.play().catch(() => setStatus('请点击视频控件中的播放按钮。'));
  if (video.requestFullscreen) video.requestFullscreen().catch(() => setStatus('请使用视频控件中的全屏按钮。'));
 };
 video.onerror = () => {
  setStatus('无法播放这个文件，请返回片库检查格式、文件位置或登录状态。');
  if (session) session.end().catch(()=>{});
 };
 video.onended = () => {if (session) session.end().catch(()=>{});};
 window.addEventListener('pagehide', () => {
  video.pause();
  if (session) session.end().catch(()=>{});
 });

 enter.onclick = async () => {
  if (!supported || session) return;
  enter.disabled = true;
  let active = null;
  let canvas = null;
  let renderer = null;
  let problem = '';
  function cleanup() {
   if (session !== active) return;
   session = null;
   video.pause();
   renderer?.dispose();
   enter.disabled = !supported;
   setStatus(problem || '已退出 VR，可以继续播放。');
  }
  try {
   // Request the session directly from the click so the browser retains user activation.
   const pending = navigator.xr.requestSession('immersive-vr');
   if (video.ended) video.currentTime = 0;
   const playing = video.play().then(() => true, () => false);
   active = await pending;
   session = active;
   active.addEventListener('end', cleanup, {once:true});
   canvas = document.createElement('canvas');
   const gl = canvas.getContext('webgl', {xrCompatible:true,alpha:false,antialias:false,depth:false});
   if (!gl) throw Error('当前浏览器无法创建 VR 画面。');
   await gl.makeXRCompatible();
   if (session !== active) return;
   renderer = createRenderer(gl, video);
   const layer = new XRWebGLLayer(active, gl, {depth:false,stencil:false,antialias:false});
   active.updateRenderState({baseLayer:layer});
   const space = await active.requestReferenceSpace('local');
   if (session !== active) return;
   if (!await playing) throw Error('视频无法开始播放，请先在网页确认本片可以播放。');
   active.addEventListener('select', () => {
    if (video.paused) video.play().catch(()=>{}); else video.pause();
   });
   active.addEventListener('squeezestart', () => active.end().catch(()=>{}));
   canvas.addEventListener('webglcontextlost', () => {
    problem = '头显暂停了图像渲染，请重新进入 VR。';
    active.end().catch(()=>{});
   }, {once:true});
   const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
   function frame(_time, xrFrame) {
    if (session !== active) return;
    try {
     if (Math.max(video.videoWidth,video.videoHeight)>maxTexture) throw Error('此视频分辨率超过浏览器 VR 纹理上限，请用系统播放器。');
     const pose = xrFrame.getViewerPose(space);
     gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
     gl.clearColor(0,0,0,1); gl.clear(gl.COLOR_BUFFER_BIT);
     if (pose && video.readyState >= 2) renderer.draw(format.value, pose.views, layer);
     active.requestAnimationFrame(frame);
    } catch (error) {
     problem = error.message || '渲染中断，请重新进入 VR。';
     active.end().catch(()=>{});
    }
   }
   active.requestAnimationFrame(frame);
  } catch (error) {
   problem = error.name === 'NotAllowedError' ? '浏览器没有授予 VR 权限，请在头显确认后重试。' :
    error.name === 'NotSupportedError' ? unavailable : error.message || 'VR 启动失败，可以全屏播放。';
   if (active && session === active) await active.end().catch(cleanup);
   else if (!active) cleanup();
  }
 };

 // Reconstruct the viewing ray using each eye's asymmetric projection and headset orientation.
 function createRenderer(gl, media) {
  function shader(kind, source) {
   const sh = gl.createShader(kind);
   gl.shaderSource(sh, source); gl.compileShader(sh);
   if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error('头显无法编译视频着色器。');
   return sh;
  }
  const vs = shader(gl.VERTEX_SHADER, 'attribute vec2 pos; varying vec2 ndc; void main(){ndc=pos;gl_Position=vec4(pos,0.,1.);}');
  const fs = shader(gl.FRAGMENT_SHADER, `precision highp float;
   varying vec2 ndc;
   uniform mat4 projection, eyePose;
   uniform sampler2D movie;
   uniform float span, aspect;
   uniform vec4 crop;
   uniform vec2 texel;
   void main(){
    vec3 local=vec3((ndc.x+projection[2][0])/projection[0][0],(ndc.y+projection[2][1])/projection[1][1],-1.);
    vec3 ray=normalize(mat3(eyePose)*local);
    vec2 uv;
    if(span==0.){
     if(ray.z>=0.){gl_FragColor=vec4(0.,0.,0.,1.);return;}
     uv=vec2(.5)+vec2(ray.x,-ray.y*aspect)/(-ray.z*2.);
    }else{
     uv=vec2(.5+atan(ray.x,-ray.z)/span,.5-asin(clamp(ray.y,-1.,1.))/3.14159265);
    }
    if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))){gl_FragColor=vec4(0.,0.,0.,1.);return;}
    vec2 sampleUV=clamp(crop.xy+uv*crop.zw,crop.xy+.5*texel,crop.xy+crop.zw-.5*texel);
    gl_FragColor=texture2D(movie,sampleUV);
   }`);
  const program = gl.createProgram();
  gl.attachShader(program,vs); gl.attachShader(program,fs); gl.linkProgram(program);
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error('头显无法建立视频渲染管线。');
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program,'pos');
  gl.enableVertexAttribArray(pos); gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,texture);
  for (const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,key,gl.LINEAR);
  for (const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,key,gl.CLAMP_TO_EDGE);
  const location = Object.fromEntries(['span','aspect','crop','texel','projection','eyePose'].map(k=>[k,gl.getUniformLocation(program,k)]));
  let previousTime = -1;
  let width = 0, height = 0, callback;
  let freshFrame = true;
  const decoded = () => {
   freshFrame = true;
   callback = media.requestVideoFrameCallback(decoded);
  };
  if (media.requestVideoFrameCallback) callback = media.requestVideoFrameCallback(decoded);
  return {
   draw(mode,views,layer) {
    if (freshFrame || (callback === undefined && media.currentTime !== previousTime)) {
     if (width !== media.videoWidth || height !== media.videoHeight) {
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,media);
      width = media.videoWidth; height = media.videoHeight;
     } else {
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGB,gl.UNSIGNED_BYTE,media);
     }
     freshFrame = false;
     previousTime = media.currentTime;
    }
    const half = ['13','11','10'].includes(mode);
    const side = ['13','5'].includes(mode);
    const top = ['11','3'].includes(mode);
    gl.uniform1f(location.span,mode==='0' ? 0 : half ? Math.PI : 2*Math.PI);
    gl.uniform1f(location.aspect,media.videoWidth/media.videoHeight);
    gl.uniform2f(location.texel,1/media.videoWidth,1/media.videoHeight);
    for (const view of views) {
     const vp = layer.getViewport(view);
     gl.viewport(vp.x,vp.y,vp.width,vp.height);
     const right = view.eye==='right';
     gl.uniform4f(location.crop,side && right ? .5 : 0,top && right ? .5 : 0,side ? .5 : 1,top ? .5 : 1);
     gl.uniformMatrix4fv(location.projection,false,view.projectionMatrix);
     gl.uniformMatrix4fv(location.eyePose,false,view.transform.matrix);
     gl.drawArrays(gl.TRIANGLES,0,3);
    }
   },
   dispose() {
    if (callback !== undefined) media.cancelVideoFrameCallback(callback);
    gl.deleteTexture(texture); gl.deleteBuffer(buffer); gl.deleteProgram(program);
   }
  };
 }
})();
