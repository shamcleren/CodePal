import * as T from "three";
import type { Skin } from "./skins";
export function sea(parent: T.Group, s: Skin) {
  const time = { value: 0 };
  const shader = new T.ShaderMaterial({
    uniforms: {
      time,
      deep: { value: new T.Color(s.sea) },
      swell: { value: new T.Color(s.swell) },
      shine: { value: new T.Color(s.foam) },
    },
    vertexShader: `varying vec3 world;
    void main(){vec4 p=modelMatrix*vec4(position,1.);world=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader: `
    varying vec3 world; uniform float time;uniform vec3 deep,swell,shine;
    float noise(vec2 p){return fract(sin(dot(p,vec2(117.3,52.8)))*43758.54);}
    void main(){
      vec2 p=world.xz;
      float d=length(p);
      vec2 cell=floor(vec2((p.x-.55*p.y)*2.,(p.y+.55*p.x)*11.));
      float seed=noise(cell);
      float wave=sin(seed*12.+time*.92+p.x*.55+p.y*.74);
      vec2 field=abs(mod(p+5.5,11.)-5.5);
      float coast=abs(max(field.x,field.y)-4.2);
      float foam=exp(-coast*1.9)*step(max(abs(p.x),abs(p.y)),15.7)*step(min(abs(p.x),abs(p.y)),4.2);
      float l=.08+.34*exp(-d*.026)+.07*wave+.04*seed+foam*.48+.09*sin(.29*p.x+.56*p.y+.3*time);
      vec3 col=mix(deep,swell,clamp(l,0.,1.));
      col+=shine*(.10+foam*.86)*smoothstep(.95,1.,seed)*max(0.,wave);
      col=mix(col,deep,smoothstep(14.,36.,d));
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`,
  });
  const plane = new T.Mesh(new T.PlaneGeometry(300, 300), shader);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = -1;
  parent.add(plane);
  return (t: number) => {
    time.value = t;
  };
}
