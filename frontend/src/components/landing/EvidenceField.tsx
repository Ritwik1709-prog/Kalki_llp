import { useEffect, useRef } from "react";

const N = 36000;
// Approved prototype shaders, preserved verbatim.
const VS=`#version 300 es
precision highp float;
in float aIndex; in vec4 aRand;
uniform float uScroll,uTime,uWT,uVel,uHalt,uAspect,uDpr,uS,uDim;
uniform vec2 uMouse,uMouseVel;
out vec3 vCol; out float vAlpha; out float vCoc;
const float PI=3.14159265;
const vec3 PLAT=vec3(.961,.961,.969),SILV=vec3(.725,.725,.773),SLATE=vec3(.322,.322,.376);
const vec3 CR=vec3(.863,.149,.149),AM=vec3(.851,.467,.024),EM=vec3(.063,.725,.506);
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float h(float n){return fract(sin(n*12.9898+4.1)*43758.5453);}
vec3 curl(vec3 p,float t){
  float a=cos(p.x*1.9+p.y*1.2+t*.5),b=cos(p.z*1.5+p.x*1.3-t*.7),c=cos(p.y*1.7+p.z*1.1+t);
  return vec3(1.2*a-1.5*b, 1.1*c-1.9*a, 1.3*b-1.7*c);
}
void form(int c,float idx,vec3 r,out vec3 p,out vec4 tn,out float br){
  tn=vec4(0.);br=1.;float u=r.x,v=r.y,w=r.z;
  if(c==0){ // Cross-examination collision
    float s=step(18000.,idx);
    float x=-.2+u*4.6,y=(v-.5)*4.4;
    if(s<.5) y=(floor(v*80.)+.5)/80.*4.4-2.2; else x=-.2+(floor(u*100.)+.5)/100.*4.6;
    float wA=.38*sin(x*1.3+uWT*.5)+.2*sin(y*1.7-uWT*.35);
    float wB=.38*sin(x*1.1-uWT*.42+1.7)+.2*sin(y*1.4+uWT*.3);
    float z=mix(.75*y+wA,-.75*y+wB,s);
    float d=abs(1.5*y+wA-wB),sm=exp(-d*8.);
    vec3 q=vec3(x-1.8,y,z);q.xz=rot(.6)*q.xz;q.xy=rot(.28)*q.xy;p=q+vec3(1.8,0,0);
    float edge=smoothstep(.86,.96,max(abs(u-.5),abs(v-.5))*2.);
    float ca=sm*uHalt,aa=edge*uHalt*.85;
    tn=vec4((CR*ca+AM*aa)/max(ca+aa,1e-4),clamp(ca*1.2+aa,0.,1.));
    br=.8+sm*mix(1.,2.2,uHalt)+aa*.6;
  } else if(c==1){ // Five strata
    float k=mod(idx,5.);
    float x=.3+u*3.3+k*.35,y=(floor(v*64.)+.5)/64.*4.2-2.1;
    float z=1.7-k*1.45+.3*sin(x*1.3+k*1.7);
    vec3 q=vec3(x-2.,y,z);q.xz=rot(.35)*q.xz;p=q+vec3(2.,0,0);
    float dx=mod(uTime*.5,6.5)-(k+.5),lit=exp(-dx*dx*1.4);
    br=.5+2.*lit;tn=vec4(PLAT,lit*.8);
  } else if(c==2){ // Tectonic split
    float sg=mod(idx,2.)*2.-1.;
    vec2 dr=vec2(cos(.52),sin(.52)),pr=vec2(-dr.y,dr.x);
    float a=(u-.5)*7.2,b0=v*2.4,g=.42;
    vec2 xy=dr*(a+sg*.9)+pr*sg*(g+b0);
    float z=sg*b0*.55+(w-.5)*.05,ed=exp(-b0*6.);
    tn=vec4(CR,ed*.95);br=.55+ed*2.2;
    if(w>.965){
      float a2=(floor(u*14.)/14.-.5)*4.;
      xy=dr*(a2+(v*2.-1.)*.9)+pr*mix(-g,g,v);z=sin(v*PI)*.55;tn=vec4(CR,1.);br=1.8;
    }
    p=vec3(xy+vec2(1.9,0.),z);
  } else if(c==3){ // Quad-ribbon braid
    float k=mod(idx,4.),th=u*2.*PI,R=1.5,tr=.45;
    float ph=k*PI*.5+th*1.5+uTime*.2+(v-.5)*.55;
    float rr=tr+(w-.5)*.07;
    vec3 q=vec3((R+rr*cos(ph))*cos(th),(R+rr*cos(ph))*sin(th),rr*sin(ph));
    q.yz=rot(1.05)*q.yz;q.xz=rot(uTime*.12)*q.xz;p=q+vec3(2.3,0,0);
    br=.65+.55*sin(ph+th);
  } else if(c==4){ // Hollow containment horizon
    float q=pow(u,2.4),rho=1.75+q*1.6,a=v*2.*PI+uTime*.12/rho;
    vec3 o=vec3(cos(a)*rho,sin(a)*rho,(w-.5)*mix(.25,2.4,q));
    o.yz=rot(.3)*o.yz;p=o+vec3(2.3,0,0);
    float lip=1.-smoothstep(0.,.18,rho-1.75);
    tn=vec4(AM,lip*.9);br=.7+lip*1.3;
  } else { // Obsidian eclipse horizon
    float th=(u-.5)*1.15;
    vec3 q=vec3(9.5*sin(th),-10.9+(9.5+(v-.5)*.07)*cos(th),(w-.5)*1.2);
    float c5=cos(th*2.6);br=.4+1.4*c5*c5;
    if(h(idx)>.84){
      float ph=fract(h(idx+3.)+uTime*.02);
      q.y+=ph*3.2;q.z=-h(idx+7.)*5.;br=(.5+c5*c5)*sin(ph*PI)*1.2;
    }
    p=q;
  }
}
void main(){
  float idx=aIndex;vec3 r=aRand.xyz;
  float sc=clamp(uScroll,0.,5.);
  int c=int(min(floor(sc),4.));float f=sc-float(c);
  float stg=aRand.w*.35,lt=smoothstep(stg,stg+.65,f);
  vec3 pA,pB;vec4 tA,tB;float bA,bB;
  form(c,idx,r,pA,tA,bA);form(c+1,idx,r,pB,tB,bB);
  vec3 p=mix(pA,pB,lt)*uS;
  float mid=sin(lt*PI);
  p+=curl(p*.8,uTime*.25+aRand.w)*mid*(.9+2.2*min(abs(uVel),1.5));
  // magnetic wake
  vec3 mw=vec3(uMouse.x*.364*uAspect*7.,uMouse.y*.364*7.,0.);
  vec3 d=p-mw;float dist=length(d),fall=exp(-dist*dist/.9);
  p+=normalize(d+1e-4)*fall*.5;p.xy+=uMouseVel*fall*1.4;
  // camera orbit
  vec3 pc=p;pc.xz=rot(uMouse.x*.1396)*pc.xz;pc.yz=rot(uMouse.y*.0698)*pc.yz;
  float dz=max(7.-pc.z,.5);
  gl_Position=vec4(pc.x/(.364*uAspect),pc.y/.364,0.,dz);
  float ndcx=pc.x/(.364*uAspect)/dz;
  // optical depth of field
  float coc=clamp(abs(dz-7.)*.22,0.,1.);
  float s0=mix(1.3,2.2,r.z)*uDpr;
  float size=s0+coc*coc*13.*uDpr;
  gl_PointSize=size;
  // colour
  float far=smoothstep(7.,13.,dz);
  vec3 col=mix(mix(PLAT,SILV,r.y),SLATE,far*.8);
  float ta=mix(tA.a,tB.a,lt);
  vec3 trgb=(tA.rgb*tA.a*(1.-lt)+tB.rgb*tB.a*lt)/max(ta,1e-4);
  col=mix(col,trgb,ta);
  float br=mix(bA,bB,lt)+fall*.8;
  float sp=step(.9965,h(idx*1.7)),tw=.5+.5*sin(uTime*2.+idx);
  col=mix(col,EM,sp*tw);br+=sp*1.5*tw;
  float dim=mix(1.,mix(.28,1.,smoothstep(-.25,.05,ndcx)),.8*uDim);
  float ratio=s0/size;
  vAlpha=clamp(.8*pow(ratio,1.6)*br*dim,0.,1.);
  vCol=col;vCoc=coc;
}`;
const FS=`#version 300 es
precision highp float;
in vec3 vCol;in float vAlpha;in float vCoc;out vec4 o;
void main(){
  vec2 c=gl_PointCoord*2.-1.;float d=length(c);if(d>1.)discard;
  float core=exp(-d*d*3.2);
  float disk=smoothstep(1.,.82,d)*(.55+.65*smoothstep(.45,.95,d));
  o=vec4(vCol,vAlpha*mix(core,disk,smoothstep(.15,.6,vCoc)));
}`;


const ANCHORS = [".editorial-hero", "#how-it-works", "#cases", "#practice", "#boundary", "section.closing"];
let warned = false;
function warnUnavailable() {
  if (!warned) console.warn("Kalki sculpture unavailable; using the static background.");
  warned = true;
}

export default function EvidenceField({ active = true }: { active?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!active) return;
    const canvas = ref.current;
    if (!canvas) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    const bootRaf = requestAnimationFrame(() => {
      if (cancelled) return;
      cleanup = initField(canvas);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(bootRaf);
      cleanup?.();
    };
  }, [active]);
  return <canvas ref={ref} className="evidence-field" aria-hidden="true" />;
}

function initField(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) { warnUnavailable(); return; }
    const shaders: WebGLShader[] = [];
    const buffers: WebGLBuffer[] = [];
    const program = gl.createProgram();
    const vao = gl.createVertexArray();
    const release = () => {
      buffers.forEach(buffer => gl.deleteBuffer(buffer));
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      shaders.forEach(shader => gl.deleteShader(shader));
    };
    try {
      if (!program || !vao) throw new Error("Allocation failed");
      for (const [type, source] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]] as const) {
        const shader = gl.createShader(type);
        if (!shader) throw new Error("Allocation failed");
        shaders.push(shader);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error("Shader failed");
        gl.attachShader(program, shader);
      }
      gl.bindAttribLocation(program, 0, "aIndex");
      gl.bindAttribLocation(program, 1, "aRand");
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("Link failed");
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      let seed = 0x4B414C4B;
      function rnd() {
        seed |= 0; seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
      }
      const idx = new Float32Array(N), rn = new Float32Array(N * 4);
      for (let i = 0; i < N; i++) {
        idx[i] = i;
        rn[i * 4] = rnd(); rn[i * 4 + 1] = rnd(); rn[i * 4 + 2] = rnd(); rn[i * 4 + 3] = rnd();
      }
      function buffer(data: Float32Array, location: number, size: number) {
        const b = gl!.createBuffer();
        if (!b) throw new Error("Allocation failed");
        buffers.push(b);
        gl!.bindBuffer(gl!.ARRAY_BUFFER, b);
        gl!.bufferData(gl!.ARRAY_BUFFER, data, gl!.STATIC_DRAW);
        gl!.enableVertexAttribArray(location);
        gl!.vertexAttribPointer(location, size, gl!.FLOAT, false, 0, 0);
      }
      buffer(idx, 0, 1); buffer(rn, 1, 4);
    } catch {
      release(); warnUnavailable(); return;
    }
    const names = ["uScroll", "uTime", "uWT", "uVel", "uHalt", "uAspect", "uDpr", "uS", "uDim", "uMouse", "uMouseVel"] as const;
    const U = Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program!, name)])) as Record<typeof names[number], WebGLUniformLocation | null>;
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.clearColor(7 / 255, 7 / 255, 9 / 255, 1);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = motion.matches, stopped = false;
    let dpr = 1, width = 1, height = 1, raf = 0, timer = 0, measurePending = false;
    let anchors = [0, 1, 2, 3, 4, 5];
    let target = 0, sm = 0, prevSm = 0, vel = 0, haltT = 0, halt = 0, wt = 0, time = 0;
    let mouseTarget = [0, 0], mouse = [0, 0], mouseVel = [0, 0];
    let last = performance.now();

    function readScroll() {
      const y = Math.max(0, window.scrollY);
      target = 5;
      for (let i = 0; i < 5; i++) {
        if (y < anchors[i + 1]) {
          target = i + Math.max(0, Math.min(1, (y - anchors[i]) / Math.max(1e-6, anchors[i + 1] - anchors[i])));
          break;
        }
      }
      if (y === 0) target = 0;
    }
    function measure() {
      measurePending = false;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth; height = Math.max(1, window.innerHeight);
      const w = Math.round(width * dpr), h = Math.round(height * dpr);
      if (canvas!.width !== w || canvas!.height !== h) { canvas!.width = w; canvas!.height = h; }
      gl!.viewport(0, 0, w, h);
      const maxY = Math.max(0, document.documentElement.scrollHeight - height);
      const gap = Math.min(1, maxY / 5);
      anchors = ANCHORS.map((selector, i) => {
        if (i === 0) return 0;
        if (i === 5) return maxY;
        const element = canvas!.parentElement?.querySelector(selector);
        // offsetTop avoids Experience's animated reveal transforms changing the anchors.
        let top = 0;
        let node = element instanceof HTMLElement ? element : null;
        while (node) { top += node.offsetTop; node = node.offsetParent as HTMLElement | null; }
        return element ? Math.max(0, Math.min(maxY, top + (element as HTMLElement).offsetHeight / 2 - height / 2)) : maxY * i / 5;
      });
      for (let i = 1; i < 5; i++) anchors[i] = Math.max(anchors[i - 1] + gap, Math.min(anchors[i], maxY - (5 - i) * gap));
      readScroll();
    }
    function draw(now: number) {
      const dt = Math.min(.05, Math.max(0, (now - last) / 1000)); last = now;
      if (reduced) {
        sm = target; prevSm = sm; vel = 0; halt = 1;
        mouse = [0, 0]; mouseVel = [0, 0];
      } else {
        time += dt;
        const k = 1 - Math.pow(1 - .065, dt * 60);
        sm += (target - sm) * k;
        const v = (sm - prevSm) / Math.max(dt, 1e-3); prevSm = sm; vel += (v - vel) * .15;
        const km = 1 - Math.pow(1 - .08, dt * 60);
        const nm = [mouse[0] + (mouseTarget[0] - mouse[0]) * km, mouse[1] + (mouseTarget[1] - mouse[1]) * km];
        mouseVel = nm.map((value, i) => Math.max(-.5, Math.min(.5, (value - mouse[i]) / Math.max(dt, 1e-3) * .012)));
        mouse = nm;
        halt += (haltT - halt) * (1 - Math.pow(1 - .045, dt * 60));
        wt += dt * Math.pow(1 - halt, 2) * (1 - Math.min(1, Math.max(0, (halt - .98) * 50)));
      }
      gl!.clear(gl!.COLOR_BUFFER_BIT);
      const aspect = width / height;
      gl!.uniform1f(U.uScroll, sm); gl!.uniform1f(U.uTime, time); gl!.uniform1f(U.uWT, wt);
      gl!.uniform1f(U.uVel, Math.max(-3, Math.min(3, vel))); gl!.uniform1f(U.uHalt, halt);
      gl!.uniform1f(U.uAspect, aspect); gl!.uniform1f(U.uDpr, dpr);
      gl!.uniform1f(U.uS, Math.max(.55, Math.min(1, aspect / 1.6)));
      gl!.uniform1f(U.uDim, 1); gl!.uniform2f(U.uMouse, mouse[0], mouse[1]); gl!.uniform2f(U.uMouseVel, mouseVel[0], mouseVel[1]);
      gl!.drawArrays(gl!.POINTS, 0, N);
    }
    function frame(now: number) {
      raf = 0;
      if (stopped || document.hidden) return;
      if (measurePending) measure();
      draw(now);
      if (!reduced) raf = requestAnimationFrame(frame);
    }
    function schedule() {
      if (stopped || document.hidden) return;
      if (reduced) {
        if (!timer) timer = window.setTimeout(() => { timer = 0; frame(performance.now()); }, 50);
      } else if (!raf) raf = requestAnimationFrame(frame);
    }
    function onScroll() { readScroll(); schedule(); }
    function onResize() { measurePending = true; schedule(); }
    function onPointer(event: PointerEvent) {
      if (!reduced) mouseTarget = [event.clientX / width * 2 - 1, -(event.clientY / height * 2 - 1)];
    }
    function onTrace(event: Event) {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "number") return;
      if (event.detail === 4) haltT = 1;
      else if (event.detail >= 0 && event.detail < 4) haltT = 0;
    }
    function pause() { cancelAnimationFrame(raf); raf = 0; window.clearTimeout(timer); timer = 0; }
    function onVisibility() {
      pause(); last = performance.now();
      if (!document.hidden) { measurePending = true; schedule(); }
    }
    function onMotion() { pause(); reduced = motion.matches; last = performance.now(); schedule(); }
    function onContextLost(event: Event) { event.preventDefault(); stopped = true; pause(); canvas!.style.visibility = "hidden"; warnUnavailable(); }
    const observer = new ResizeObserver(onResize);
    observer.observe(document.body);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("kalki-trace", onTrace);
    document.addEventListener("visibilitychange", onVisibility);
    motion.addEventListener("change", onMotion);
    canvas.addEventListener("webglcontextlost", onContextLost);
    measure(); sm = target; prevSm = sm;
    if (!document.hidden) { if (reduced) draw(last); else schedule(); }
    return () => {
      stopped = true; pause(); observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("kalki-trace", onTrace);
      document.removeEventListener("visibilitychange", onVisibility);
      motion.removeEventListener("change", onMotion);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      release();
    };
}
