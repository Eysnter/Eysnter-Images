"use strict";(self["webpackChunkeysnter_gallery_ui"]=self["webpackChunkeysnter_gallery_ui"]||[]).push([[947],{12176:function(e,t,o){o.d(t,{A:function(){return n}});var r=o(45525);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const n=(0,r.A)("EyeOffIcon",[["path",{d:"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",key:"ct8e1f"}],["path",{d:"M14.084 14.158a3 3 0 0 1-4.242-4.242",key:"151rxh"}],["path",{d:"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",key:"13bj9a"}],["path",{d:"m2 2 20 20",key:"1ooewy"}]])},15243:function(e,t,o){o.r(t),o.d(t,{default:function(){return q}});var r=o(56768),n=o(45130),a=o(24232);const s={class:"studio-login"},i={class:"login-bar"},c={class:"owner"},d=["src"],l={for:"account"},u={class:"field"},h=["placeholder"],k={for:"password"},g={class:"field"},m=["type","placeholder"],p=["aria-label"],y=["disabled"];function f(e,t,o,f,v,w){const A=(0,r.g2)("ArrowLeft"),L=(0,r.g2)("router-link"),b=(0,r.g2)("Sun"),$=(0,r.g2)("Moon"),M=(0,r.g2)("Camera"),x=(0,r.g2)("UserRound"),C=(0,r.g2)("LockKeyhole"),E=(0,r.g2)("EyeOff"),I=(0,r.g2)("Eye"),z=(0,r.g2)("ArrowRight");return(0,r.uX)(),(0,r.CE)("div",s,[(0,r.Lk)("header",i,[(0,r.bF)(L,{to:"/",class:"back"},{default:(0,r.k6)(()=>[(0,r.bF)(A,{size:17}),t[6]||(t[6]=(0,r.eW)("返回首页",-1))]),_:1}),(0,r.Lk)("button",{type:"button",class:"mode","aria-label":"切换亮暗模式",onClick:t[0]||(t[0]=(...e)=>w.toggleTheme&&w.toggleTheme(...e))},[e.$store.getters.useDarkMode?((0,r.uX)(),(0,r.Wv)(b,{key:0})):((0,r.uX)(),(0,r.Wv)($,{key:1}))])]),(0,r.Lk)("main",null,[(0,r.Lk)("form",{onSubmit:t[5]||(t[5]=(0,n.D$)(e=>w.handleLogin(v.form),["prevent"]))},[(0,r.Lk)("div",c,[(0,r.Lk)("span",null,[w.avatar&&!v.failed?((0,r.uX)(),(0,r.CE)("img",{key:0,src:w.avatar,alt:"",onError:t[1]||(t[1]=e=>v.failed=!0)},null,40,d)):((0,r.uX)(),(0,r.Wv)(M,{key:1}))]),(0,r.eW)((0,a.v_)(w.config.ownerName||"Eysnter")+"’s Photo Gallery",1)]),t[7]||(t[7]=(0,r.Lk)("h1",null,"管理端登录",-1)),(0,r.Lk)("label",l,(0,a.v_)(e.$t("login.username")),1),(0,r.Lk)("div",u,[(0,r.bF)(x),(0,r.bo)((0,r.Lk)("input",{id:"account","onUpdate:modelValue":t[2]||(t[2]=e=>v.form.username=e),autocomplete:"username",required:"",placeholder:e.$t("login.usernamePlaceholder")},null,8,h),[[n.Jo,v.form.username,void 0,{trim:!0}]])]),(0,r.Lk)("label",k,(0,a.v_)(e.$t("login.password")),1),(0,r.Lk)("div",g,[(0,r.bF)(C),(0,r.bo)((0,r.Lk)("input",{id:"password","onUpdate:modelValue":t[3]||(t[3]=e=>v.form.password=e),type:v.reveal?"text":"password",autocomplete:"current-password",required:"",placeholder:e.$t("login.adminPasswordPlaceholder")},null,8,m),[[n.hp,v.form.password]]),(0,r.Lk)("button",{type:"button","aria-label":v.reveal?"隐藏密码":"显示密码",onClick:t[4]||(t[4]=e=>v.reveal=!v.reveal)},[v.reveal?((0,r.uX)(),(0,r.Wv)(E,{key:0})):((0,r.uX)(),(0,r.Wv)(I,{key:1}))],8,p)]),(0,r.Lk)("button",{type:"submit",class:"submit",disabled:v.isLoading},[(0,r.eW)((0,a.v_)(v.isLoading?"正在验证…":"登录管理端")+" ",1),(0,r.bF)(z)],8,y)],32)])])}var v=o(45525);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const w=(0,v.A)("UserRoundIcon",[["circle",{cx:"12",cy:"8",r:"5",key:"1hypcn"}],["path",{d:"M20 21a8 8 0 0 0-16 0",key:"rfgkzh"}]]);var A=o(21086),L=o(31748),b=o(12176),$=o(82310),M=o(35844),x=o(18495);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const C=(0,v.A)("MoonIcon",[["path",{d:"M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z",key:"a7tn18"}]]);var E=o(51415),I=o(48903),z=o(457),_={mixins:[I.A],mounted(){this.initializeBackground("adminLoginBkImg",".studio-login",!1,!0)},components:{UserRound:w,LockKeyhole:A.A,Eye:L.A,EyeOff:b.A,Camera:$.A,ArrowLeft:M.A,ArrowRight:x.A,Moon:C,Sun:E.A},data(){return{isLoading:!1,reveal:!1,failed:!1,form:{username:"",password:""}}},computed:{config(){return this.$store.getters.userConfig||{}},avatar(){return this.config.logoUrl||this.config.siteIcon}},methods:{toggleTheme(){this.$store.commit("setCusDarkMode",!0),this.$store.commit("setUseDarkMode",!this.$store.getters.useDarkMode)},async handleLogin(e){if(this.isLoading)return;const{username:t,password:o}=e;this.isLoading=!0;const r=z.A.post("/api/auth/adminLogin",{username:t,password:o},{withCredentials:!0}).then(e=>({response:e})).catch(e=>({error:e}));try{const e=await r;if(e.response&&200===e.response.status){this.$store.commit("setAdminLoggedIn",!0);const e=this.$route.query.next;this.$router.replace("string"===typeof e&&/^\/(dashboard|customerConfig|systemConfig)(#[a-zA-Z]+)?$/.test(e)?e:"/dashboard")}else{const t=e.error||new Error("Unknown error");this.isLoading=!1,t.response&&401===t.response.status?this.$message.error(this.$t("login.adminFailed")):this.$message.error(this.$t("login.serverError"))}}catch(n){this.isLoading=!1,this.$message.error(this.$t("login.systemError"))}}}},W=o(71241);const U=(0,W.A)(_,[["render",f],["__scopeId","data-v-4570eb43"]]);var q=U},18495:function(e,t,o){o.d(t,{A:function(){return n}});var r=o(45525);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const n=(0,r.A)("ArrowRightIcon",[["path",{d:"M5 12h14",key:"1ays0h"}],["path",{d:"m12 5 7 7-7 7",key:"xquz4c"}]])},21086:function(e,t,o){o.d(t,{A:function(){return n}});var r=o(45525);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const n=(0,r.A)("LockKeyholeIcon",[["circle",{cx:"12",cy:"16",r:"1",key:"1au0dj"}],["rect",{x:"3",y:"10",width:"18",height:"12",rx:"2",key:"6s8ecr"}],["path",{d:"M7 10V7a5 5 0 0 1 10 0v3",key:"1pqi11"}]])},31748:function(e,t,o){o.d(t,{A:function(){return n}});var r=o(45525);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const n=(0,r.A)("EyeIcon",[["path",{d:"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",key:"1nclc0"}],["circle",{cx:"12",cy:"12",r:"3",key:"1v7zrd"}]])},35844:function(e,t,o){o.d(t,{A:function(){return n}});var r=o(45525);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const n=(0,r.A)("ArrowLeftIcon",[["path",{d:"m12 19-7-7 7-7",key:"1l729n"}],["path",{d:"M19 12H5",key:"x3x0zl"}]])},45525:function(e,t,o){o.d(t,{A:function(){return i}});var r=o(56768);o(18111),o(61701);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const n=e=>e.replace(/([a-z0-9])([A-Z])/g,"$1-$2").toLowerCase();
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
var a={xmlns:"http://www.w3.org/2000/svg",width:24,height:24,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":2,"stroke-linecap":"round","stroke-linejoin":"round"};
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const s=({size:e,strokeWidth:t=2,absoluteStrokeWidth:o,color:s,iconNode:i,name:c,class:d,...l},{slots:u})=>(0,r.h)("svg",{...a,width:e||a.width,height:e||a.height,stroke:s||a.stroke,"stroke-width":o?24*Number(t)/Number(e):t,class:["lucide",`lucide-${n(c??"icon")}`],...l},[...i.map(e=>(0,r.h)(...e)),...u.default?[u.default()]:[]]),i=(e,t)=>(o,{slots:n})=>(0,r.h)(s,{...o,iconNode:t,name:e},n)},51415:function(e,t,o){o.d(t,{A:function(){return n}});var r=o(45525);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const n=(0,r.A)("SunIcon",[["circle",{cx:"12",cy:"12",r:"4",key:"4exip2"}],["path",{d:"M12 2v2",key:"tus03m"}],["path",{d:"M12 20v2",key:"1lh1kg"}],["path",{d:"m4.93 4.93 1.41 1.41",key:"149t6j"}],["path",{d:"m17.66 17.66 1.41 1.41",key:"ptbguv"}],["path",{d:"M2 12h2",key:"1t8f8n"}],["path",{d:"M20 12h2",key:"1q8mjw"}],["path",{d:"m6.34 17.66-1.41 1.41",key:"1m8zz5"}],["path",{d:"m19.07 4.93-1.41 1.41",key:"1shlcs"}]])},82310:function(e,t,o){o.d(t,{A:function(){return n}});var r=o(45525);
/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const n=(0,r.A)("CameraIcon",[["path",{d:"M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z",key:"1tc9qg"}],["circle",{cx:"12",cy:"13",r:"3",key:"1vg3eu"}]])}}]);