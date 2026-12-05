/* DripDraft: 2D editor, garments, brushes, stickers, own photo, export, 3D view wiring. */
'use strict';
{
const $=s=>document.querySelector(s),$$=s=>document.querySelectorAll(s);
const S=1000,PS=1.5,KEY='dripdraft-v1',SKEY='dripdraft-stickers',DARK='#141414',TAU=Math.PI*2;
const cv=$('#cv'),ctx=cv.getContext('2d'),hit=document.createElement('canvas').getContext('2d');
const mkC=(w,h)=>{const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c};
const P=d=>new Path2D(d);
const join=ps=>{const q=new Path2D();ps.forEach(p=>q.addPath(p));return q};
const mirX=d=>d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g,(m,x,y)=>(S-x)+' '+y);
const circ=(x,y,r)=>{const p=new Path2D();p.moveTo(x+r,y);p.arc(x,y,r,0,TAU);return p};
const ell=(p,x,y,rx,ry,a)=>{p.moveTo(x+rx*Math.cos(a),y+rx*Math.sin(a));p.ellipse(x,y,rx,ry,a,0,TAU);p.closePath()};
const starP=(R,r,n)=>{const p=new Path2D();for(let i=0;i<n*2;i++){const a=-Math.PI/2+i*Math.PI/n,q=i%2?r:R;p[i?'lineTo':'moveTo'](Math.cos(a)*q,Math.sin(a)*q)}p.closePath();return p};
const mix=(h,a)=>{const n=parseInt(h.slice(1),16);return `rgb(${[16,8,0].map(b=>Math.round((n>>b&255)*(1-a))).join(',')})`};
const layers={};
const lay=(name,w,h)=>{let c=layers[name];if(!c||c.width!==w||c.height!==h){c=mkC(w,h);layers[name]=c}return c};

/* ---------- garment drawing helpers ---------- */
const radial=(g,x,y,r,a,col='0,0,0')=>{const gr=g.createRadialGradient(x,y,0,x,y,r);gr.addColorStop(0,`rgba(${col},${a})`);gr.addColorStop(1,`rgba(${col},0)`);g.fillStyle=gr;g.fillRect(x-r,y-r,2*r,2*r)};
const folds=(g,list)=>{g.lineCap='round';for(const w of [64,46,30,16]){g.lineWidth=w;g.strokeStyle='rgba(0,0,0,.016)';list.forEach(d=>g.stroke(P(d)))}};
const vgrad=(g,y0,y1,c)=>{const gr=g.createLinearGradient(0,y0,0,y1);gr.addColorStop(0,'#fff');gr.addColorStop(1,c);g.fillStyle=gr;g.fillRect(0,0,S,S)};
const dashed=(g,list,a=.28)=>{g.save();g.setLineDash([7,6]);g.lineWidth=2;g.strokeStyle=`rgba(0,0,0,${a})`;list.forEach(d=>g.stroke(P(d)));g.restore()};
const ribs=(g,x0,x1,y0,y1)=>{g.save();g.lineWidth=2;g.strokeStyle='rgba(0,0,0,.12)';for(let x=x0;x<=x1;x+=13){g.beginPath();g.moveTo(x,y0);g.lineTo(x,y1);g.stroke()}g.restore()};
const ribsIn=(g,d,x0,x1,y0,y1)=>{g.save();g.clip(P(d));ribs(g,x0,x1,y0,y1);g.restore()};

/* tees */
const TEE=n=>`M380 170 Q500 ${n} 620 170 L770 210 L905 335 L820 430 L748 372 L752 862 Q500 885 248 862 L252 372 L180 430 L95 335 L230 210 Z`;
const TSL='M282 196 L230 210 L95 335 L180 430 L252 372 Q262 290 282 196 Z';
const TEEL=n=>`M380 170 Q500 ${n} 620 170 L770 210 Q850 330 905 560 L925 790 L850 805 L810 590 L748 380 L752 862 Q500 885 248 862 L252 380 L190 590 L150 805 L75 790 L95 560 Q150 330 230 210 Z`;
const TLS='M282 196 L230 210 Q150 330 95 560 L75 790 L150 805 L190 590 L252 380 Q262 290 282 196 Z';
const TLC='M78 762 L156 772 L150 805 L75 790 Z';
const TEEO=n=>`M385 165 Q500 ${n} 615 165 L800 205 L935 390 L840 470 L770 400 L782 885 Q500 905 218 885 L230 400 L160 470 L65 390 L200 205 Z`;
const TOS='M215 202 L200 205 L65 390 L160 470 L230 400 Q220 300 215 202 Z';
const TEET=n=>`M395 150 Q500 ${n} 605 150 L680 160 Q690 300 760 380 L752 862 Q500 885 248 862 L240 380 Q310 300 320 160 Z`;
const TARM='M320 160 Q310 300 240 380 L257 384 Q328 306 337 162 Z';
const shTee=(fl,arms)=>g=>{g.globalCompositeOperation='multiply';vgrad(g,150,900,'#d4d4d4');folds(g,fl);arms.forEach(([x,y])=>radial(g,x,y,110,.22));g.globalCompositeOperation='screen';radial(g,430,330,300,.13,'255,255,255')};
const F_TEE=['M300 560 Q340 700 318 850','M700 520 Q665 690 702 850','M150 362 Q185 385 214 418','M850 362 Q815 385 786 418'];

/* hoodies */
const HB=n=>`M335 225 L245 255 Q150 380 112 560 L118 790 L200 796 L232 590 L262 470 L262 805 L738 805 L738 470 L768 590 L800 796 L882 790 L888 560 Q850 380 755 255 L665 225 Q500 ${n} 335 225 Z`;
const SWB=n=>`M380 205 L245 255 Q150 380 112 560 L118 790 L200 796 L232 590 L262 470 L262 805 L738 805 L738 470 L768 590 L800 796 L882 790 L888 560 Q850 380 755 255 L620 205 Q500 ${n} 380 205 Z`;
const HSL='M300 237 L245 255 Q150 380 112 560 L118 790 L200 796 L232 590 L262 470 Q268 340 300 237 Z';
const HCF='M117 748 L207 752 L200 796 L118 790 Z';
const HWB='M262 760 L738 760 L738 805 L262 805 Z';
const HHF='M335 225 Q330 120 500 110 Q670 120 665 225 Q690 262 640 286 Q500 330 360 286 Q310 262 335 225 Z';
const HHB='M330 258 Q298 92 500 76 Q702 92 670 258 Q500 305 330 258 Z';
const HIN='M402 262 Q405 158 500 150 Q595 158 598 262 Q500 300 402 262 Z';
const STR='M459 290 L471 290 L465 430 L453 430 Z M529 290 L541 290 L547 430 L535 430 Z';
const ZPK='M325 565 L482 565 L482 745 L298 745 Z';
const shHood=(front,hood)=>g=>{g.globalCompositeOperation='multiply';vgrad(g,90,820,'#cdcdcd');folds(g,['M130 640 Q170 628 222 648','M128 705 Q165 690 210 712','M870 640 Q830 628 778 648','M872 705 Q835 690 790 712','M330 470 Q350 600 320 740','M670 470 Q650 600 680 740']);radial(g,262,470,100,.22);radial(g,738,470,100,.22);if(hood)radial(g,500,front?300:290,230,.22);g.globalCompositeOperation='screen';radial(g,420,420,280,.12,'255,255,255')};
const hRibs=g=>{ribs(g,270,730,764,802);ribsIn(g,HCF,110,210,740,800);ribsIn(g,mirX(HCF),790,890,740,800)};

/* sneakers */
const SN={
  mid:'M128 598 L888 590 Q918 600 915 636 Q912 672 880 674 L140 674 Q120 668 121 636 Q122 606 128 598 Z',
  out:'M140 664 L880 664 Q912 668 910 688 Q906 712 870 714 L170 714 Q130 712 126 690 Q124 668 140 664 Z',
  toe:'M760 600 L890 600 Q912 560 892 528 Q868 488 790 470 Q745 520 760 600 Z',
  panel:'M330 470 Q330 455 345 452 L545 430 Q560 428 568 440 L640 548 Q645 560 630 562 L410 575 Q395 576 390 565 Z'
};
const SNT={
  low:{tongue:'M508 352 Q516 316 566 314 Q598 316 598 350 L596 412 L545 396 Z',
    upper:'M175 350 Q300 392 430 372 L520 345 L600 410 Q700 450 790 470 Q868 488 892 528 Q912 560 890 600 L132 605 Q150 450 175 350 Z',
    heel:'M132 605 L330 603 Q335 500 290 430 Q250 380 182 372 Q150 450 132 605 Z',
    eyestay:'M520 345 L600 410 Q700 450 790 470 L782 500 Q690 482 588 440 L508 372 Z',
    collar:'M175 350 Q300 392 430 372 L520 345 L528 366 L436 395 Q300 418 180 377 Z',
    tab:'M178 352 Q160 328 148 340 Q138 400 140 452 L157 450 Q160 400 178 352 Z',
    laces:[[540,380,-.87],[585,418,-.87],[640,440,-1.27],[695,457,-1.27],[750,474,-1.27]],
    eyelets:[[562,410],[612,439],[668,457],[722,473]],
    stitch:['M772 598 Q754 525 796 482','M318 600 Q322 505 282 440 Q248 395 190 386','M346 465 L548 444 L622 551 L412 563 Z','M145 612 L880 604','M150 650 L885 650'],
    label:{x:568,y:334},y0:300,ctr:500},
  high:{tongue:'M445 212 Q450 168 492 166 Q530 168 532 210 L612 405 L600 410 L520 300 Z',
    upper:'M178 200 Q320 222 452 205 L520 300 L600 410 Q700 450 790 470 Q868 488 892 528 Q912 560 890 600 L132 605 Q140 400 178 200 Z',
    heel:'M132 605 L330 603 Q335 500 300 420 Q260 330 180 300 Q145 450 132 605 Z',
    eyestay:'M452 205 L520 300 L600 410 Q700 450 790 470 L782 500 Q690 482 588 440 L506 325 L436 225 Z',
    collar:'M178 200 Q320 222 452 205 L446 230 Q320 248 180 226 Z',
    tab:'M182 204 Q160 182 150 194 Q138 260 142 322 L160 320 Q162 262 182 204 Z',
    patch:'M409 320 A44 44 0 1 0 321 320 A44 44 0 1 0 409 320 Z',
    laces:[[470,252,-.62],[500,294,-.62],[540,350,-.62],[580,405,-.62],[640,440,-1.27],[695,457,-1.27],[750,474,-1.27]],
    eyelets:[[477,279],[512,328],[552,383],[605,430],[665,458],[719,475]],
    stitch:['M772 598 Q754 525 796 482','M318 600 Q322 505 292 428 Q256 340 186 312','M346 465 L548 444 L622 551 L412 563 Z','M145 612 L880 604','M150 650 L885 650','M400 320 A35 35 0 1 0 330 320 A35 35 0 1 0 400 320 Z'],
    label:{x:490,y:190},y0:180,ctr:430},
  slip:{upper:'M175 380 Q320 420 470 400 Q560 395 640 430 Q720 455 790 470 Q868 488 892 528 Q912 560 890 600 L132 605 Q150 470 175 380 Z',
    vamp:'M560 600 L890 600 Q912 560 892 528 Q868 488 790 470 Q720 455 640 430 Q600 470 580 520 Q565 560 560 600 Z',
    heel:'M132 605 L300 603 Q305 520 270 460 Q235 412 180 402 Q150 490 132 605 Z',
    gore:'M598 432 L640 430 Q622 452 606 476 Q596 456 598 432 Z',
    collar:'M175 380 Q320 420 470 400 Q560 395 640 430 L634 450 Q560 418 470 422 Q320 442 178 404 Z',
    stripe:'M136 572 L886 566 Q890 580 888 592 L134 598 Z',
    stitch:['M572 598 Q575 540 600 492 Q616 462 636 446','M182 414 Q320 452 470 432 Q556 428 628 460','M290 600 Q296 520 262 466','M140 568 L884 562','M150 650 L885 650'],
    y0:330,ctr:500}
};
const lacesPath=list=>{const p=new Path2D();list.forEach(([cx,cy,b],i)=>{const a=b+(i%2?.35:-.35),ca=Math.cos(a),sa=Math.sin(a),pts=[[-23,-5.5],[23,-5.5],[23,5.5],[-23,5.5]].map(([x,y])=>[cx+x*ca-y*sa,cy+x*sa+y*ca]);p.moveTo(...pts[0]);pts.slice(1).forEach(q=>p.lineTo(...q));p.closePath()});return p};
const shSn=y0=>g=>{g.globalCompositeOperation='multiply';vgrad(g,y0,720,'#cbcbcb');folds(g,['M705 455 Q725 505 752 540','M668 446 Q688 490 712 530']);radial(g,140,560,120,.18);g.globalCompositeOperation='screen';radial(g,825,525,120,.25,'255,255,255');radial(g,330,470,220,.1,'255,255,255')};
const dtSn=(st,ey)=>g=>{g.save();g.lineWidth=2;g.strokeStyle='rgba(0,0,0,.18)';for(let x=172;x<872;x+=22){g.beginPath();g.moveTo(x,690);g.lineTo(x,708);g.stroke()}g.restore();dashed(g,st);g.fillStyle='rgba(0,0,0,.6)';(ey||[]).forEach(([x,y])=>g.fill(circ(x,y,4.5)))};

/* ---------- products ---------- */
const PRODS={
  tee:{n:'Футболка',types:{classic:'Классика',oversize:'Оверсайз',long:'Лонгслив',tank:'Майка'},sizes:['XS','S','M','L','XL','XXL'],def:'M',sides:[['front','Перед'],['back','Спина']],
    colors:{body:'#ffffff',sleeves:'#141414',collar:'#141414',cuffs:'#141414'},names:{body:'Корпус',sleeves:'Рукава',cuffs:'Манжеты',collar:'Воротник'}},
  hoodie:{n:'Худи',types:{hoodie:'Худи',zip:'На молнии',sweat:'Свитшот'},sizes:['XS','S','M','L','XL','XXL'],def:'M',sides:[['front','Перед'],['back','Спина']],
    colors:{body:'#2340d8',sleeves:'#2340d8',hood:'#2340d8',pocket:'#2340d8',cuffs:'#ffd400',band:'#ffd400',strings:'#ffffff',zip:'#cfcfcf',collar:'#ffd400'},
    names:{body:'Корпус',sleeves:'Рукава',hood:'Капюшон',pocket:'Карман',collar:'Воротник',cuffs:'Манжеты',band:'Пояс',zip:'Молния',strings:'Шнурки'}},
  sneaker:{n:'Кроссовок',types:{low:'Низкие',high:'Высокие',slip:'Слипоны'},sizes:['36','37','38','39','40','41','42','43','44','45','46'],def:'42',sides:[['out','Снаружи'],['in','Внутри']],
    colors:{upper:'#ffffff',toe:'#ffffff',heel:'#141414',side:'#ff2e74',eyestay:'#141414',collar:'#ffd400',tongue:'#ffffff',tab:'#ffd400',laces:'#ffffff',mid:'#ffffff',out:'#1a1a1a'},
    names:{upper:'Основа',toe:'Носок',heel:'Пятка',side:'Боковая панель',eyestay:'Шнуровка',collar:'Воротник',tongue:'Язык',tab:'Ушко',laces:'Шнурки',mid:'Подошва',out:'Протектор'}},
  photo:{n:'Своё фото',types:null,sizes:null,sides:[['photo','Фото']],colors:{tint:'#ffffff'},names:{tint:'Вещь'}}
};
const NAMEOV={'tee-tank':{collar:'Окантовка'},'sneaker-slip':{eyestay:'Резинка',collar:'Окантовка',side:'Полоса'},'sneaker-high':{side:'Нашивки'}};
const SPEC={
  tee(t,side){
    const b=side==='back';
    if(t==='oversize'){const o=TEEO(b?192:240);return{parts:[{id:'body',d:o},{id:'sL',ref:'sleeves',d:TOS},{id:'sR',ref:'sleeves',d:mirX(TOS)},
      {id:'neck',ref:'body',dark:.3,nofill:true,d:b?'M385 165 Q500 145 615 165 Q500 192 385 165 Z':'M385 165 Q500 240 615 165 Q500 135 385 165 Z'},
      {id:'collar',d:b?'M385 165 Q500 192 615 165 L631 175 Q500 210 369 175 Z':'M385 165 Q500 240 615 165 L635 169 Q500 266 365 169 Z'}],
      clipD:[o],pa:b?{x:310,y:250,w:380,h:520}:{x:330,y:280,w:340,h:450},
      shade:shTee(['M310 560 Q350 720 330 870','M690 540 Q655 700 690 870','M115 360 Q150 390 180 425','M885 360 Q850 390 820 425'],[[232,400],[768,400]]),
      detail:g=>dashed(g,['M222 866 Q500 886 778 866','M75 378 L170 458','M925 378 L830 458',b?'M371 177 Q500 208 629 177':'M376 170 Q500 254 624 170']),label:b?null:{x:500,y:168}}}
    if(t==='tank'){const o=TEET(b?220:300);return{parts:[{id:'body',d:o},...(b?[]:[{id:'neck',ref:'body',dark:.3,nofill:true,d:'M395 150 Q500 300 605 150 Q500 220 395 150 Z'}]),
      {id:'collar',d:(b?'M395 150 Q500 220 605 150 L620 155 Q500 245 380 155 Z ':'M395 150 Q500 300 605 150 L622 152 Q500 330 378 152 Z ')+TARM+' '+mirX(TARM)}],
      clipD:[o],pa:b?{x:330,y:240,w:340,h:500}:{x:345,y:290,w:310,h:430},
      shade:shTee(['M320 560 Q350 700 330 850','M680 540 Q650 690 680 850'],[[245,390],[755,390]]),
      detail:g=>dashed(g,['M250 842 Q500 864 750 842']),label:b?null:{x:500,y:202}}}
    const L=t==='long',o=(L?TEEL:TEE)(b?195:245),sl=L?TLS:TSL;
    return{parts:[{id:'body',d:o},{id:'sL',ref:'sleeves',d:sl},{id:'sR',ref:'sleeves',d:mirX(sl)},...(L?[{id:'cL',ref:'cuffs',d:TLC},{id:'cR',ref:'cuffs',d:mirX(TLC)}]:[]),
      {id:'neck',ref:'body',dark:.3,nofill:true,d:b?'M380 170 Q500 150 620 170 Q500 195 380 170 Z':'M380 170 Q500 245 620 170 Q500 140 380 170 Z'},
      {id:'collar',d:b?'M380 170 Q500 195 620 170 L636 181 Q500 213 364 181 Z':'M380 170 Q500 245 620 170 L640 176 Q500 272 360 176 Z'}],
      clipD:[o],pa:b?{x:320,y:250,w:360,h:500}:{x:340,y:290,w:320,h:420},
      shade:shTee(L?['M300 560 Q340 700 318 850','M700 520 Q665 690 702 850','M110 600 Q140 612 178 600','M100 690 Q135 702 168 688','M890 600 Q860 612 822 600','M900 690 Q865 702 832 688']:F_TEE,[[255,385],[745,385]]),
      detail:g=>{dashed(g,['M250 842 Q500 864 750 842',b?'M366 182 Q500 214 634 182':'M372 175 Q500 258 628 175',...(L?[]:['M107 324 L192 419','M893 324 L808 419'])]);if(L){ribsIn(g,TLC,70,160,755,810);ribsIn(g,mirX(TLC),840,930,755,810)}},
      label:b?null:{x:500,y:178}};
  },
  hoodie(t,side){
    const f=side==='front',base=[{id:'cL',ref:'cuffs',d:HCF},{id:'cR',ref:'cuffs',d:mirX(HCF)},{id:'band',d:HWB}];
    if(t==='sweat'){const o=SWB(f?275:230),sl=HSL.replace('M300 237','M300 235');return{parts:[{id:'body',d:o},{id:'sL',ref:'sleeves',d:sl},{id:'sR',ref:'sleeves',d:mirX(sl)},...base,
      ...(f?[{id:'neck',ref:'body',dark:.32,nofill:true,d:'M380 205 Q500 275 620 205 Q500 172 380 205 Z'}]:[]),
      {id:'collar',d:f?'M380 205 Q500 275 620 205 L642 213 Q500 305 358 213 Z':'M380 205 Q500 230 620 205 L638 216 Q500 250 362 216 Z'}],
      clipD:[o],pa:f?{x:330,y:300,w:340,h:400}:{x:320,y:280,w:360,h:440},shade:shHood(f,false),detail:hRibs,label:f?{x:500,y:200}:null}}
    const o=HB(f?300:250),sleeves=[{id:'sL',ref:'sleeves',d:HSL},{id:'sR',ref:'sleeves',d:mirX(HSL)}];
    if(!f)return{parts:[{id:'body',d:o},...sleeves,...base,{id:'hood',d:HHB}],clipD:[o,HHB],pa:{x:320,y:340,w:360,h:390},shade:shHood(false,true),detail:g=>{hRibs(g);dashed(g,['M500 80 Q506 190 500 302'],.32)}};
    const z=t==='zip';
    return{parts:[{id:'body',d:o},...sleeves,...base,{id:'pocket',d:z?ZPK+' '+mirX(ZPK):'M345 565 L655 565 L700 742 L300 742 Z'},{id:'hood',d:HHF},{id:'hin',ref:'hood',dark:.45,nofill:true,d:HIN},...(z?[{id:'zip',d:'M492 300 L508 300 L508 805 L492 805 Z'}]:[]),{id:'strings',d:STR}],
      clipD:[o,HHF],pa:z?{x:300,y:330,w:175,h:200}:{x:350,y:330,w:300,h:215},shade:shHood(true,true),label:{x:500,y:196},
      detail:g=>{hRibs(g);g.lineWidth=5;g.strokeStyle='rgba(0,0,0,.3)';g.stroke(P(z?'M325 565 L298 745 M675 565 L702 745':'M345 565 L300 742 M655 565 L700 742'));dashed(g,[z?'M330 576 L478 576 M522 576 L670 576':'M352 576 L648 576']);
        if(z){g.save();g.strokeStyle='rgba(0,0,0,.35)';g.lineWidth=1.5;for(let y=306;y<802;y+=7){g.beginPath();g.moveTo(493,y);g.lineTo(507,y);g.stroke()}g.fillStyle='#bdbdbd';g.fillRect(494,300,12,32);g.fillStyle='rgba(0,0,0,.4)';g.fillRect(497,320,6,8);g.restore()}
        g.fillStyle='#d6d6d6';g.fillRect(451,428,14,22);g.fillRect(535,428,14,22);g.fillStyle='rgba(0,0,0,.55)';g.fill(circ(465,292,5));g.fill(circ(535,292,5))}};
  },
  sneaker(t,side){
    const m=side==='in',k=SNT[t]||SNT.low;let parts,clip;
    if(t==='slip'){parts=[{id:'upper',d:k.upper},{id:'heel',d:k.heel},{id:'side',d:k.stripe},{id:'toe',d:k.vamp},{id:'eyestay',d:k.gore},{id:'collar',d:k.collar},{id:'mid',d:SN.mid},{id:'out',d:SN.out}];clip=[k.upper,SN.mid,SN.out]}
    else{parts=[{id:'tongue',d:k.tongue},{id:'upper',d:k.upper},{id:'heel',d:k.heel},{id:'toe',d:SN.toe},{id:'side',d:SN.panel+(k.patch?' '+k.patch:'')},{id:'eyestay',d:k.eyestay},{id:'collar',d:k.collar},{id:'tab',d:k.tab},{id:'laces',path:lacesPath(k.laces)},{id:'mid',d:SN.mid},{id:'out',d:SN.out}];clip=[k.tongue,k.upper,SN.mid,SN.out]}
    return{parts,clipD:clip,mirror:m,ctr:{x:m?480:520,y:k.ctr},shade:shSn(k.y0),detail:dtSn(k.stitch,k.eyelets),label:k.label||null};
  }
};
const mk=o=>{o.parts=o.parts.map(p=>({...p,key:p.ref||p.id,path:p.path||P(p.d)}));o.clip=join(o.clipD.map(P));return o};
const PHOTO_DEF={photo:true,parts:[],ctr:{x:500,y:500}};
const DC={};

/* ---------- built-in stickers ---------- */
const hl=(g,x,y,r)=>{g.fillStyle='rgba(255,255,255,.5)';g.fill(circ(x,y,r))};
const STK=[
  {k:'star',c:'#ffd400',sil:starP(82,37,5),paint(g,c){g.fillStyle=c;g.fill(this.sil);g.fillStyle='rgba(255,255,255,.45)';g.fill(starP(38,17,5))}},
  {k:'heart',c:'#ff2e74',sil:P('M0 66 C-96 4 -76 -72 -22 -66 C-6 -64 0 -50 0 -44 C0 -50 6 -64 22 -66 C76 -72 96 4 0 66 Z'),paint(g,c){g.fillStyle=c;g.fill(this.sil);hl(g,-38,-36,14)}},
  {k:'bolt',c:'#ffd400',sil:P('M18 -84 L-50 10 L-6 10 L-24 84 L54 -18 L8 -18 L34 -84 Z'),paint(g,c){g.fillStyle=c;g.fill(this.sil);g.lineWidth=5;g.strokeStyle=DARK;g.stroke(this.sil)}},
  {k:'flame',c:'#ff6a00',sil:P('M0 -84 C32 -42 72 -20 58 30 C48 66 22 82 0 82 C-22 82 -52 66 -58 30 C-64 -6 -36 -22 -26 -52 C-14 -26 -4 -22 0 -84 Z'),paint(g,c){g.fillStyle=c;g.fill(this.sil);g.fillStyle='#ffd400';g.fill(P('M0 -8 C16 12 30 26 26 46 C21 66 9 74 0 74 C-10 74 -26 64 -26 46 C-26 26 -10 20 0 -8 Z'))}},
  {k:'smile',c:'#ffd400',sil:circ(0,0,78),paint(g,c){g.fillStyle=c;g.fill(this.sil);g.fillStyle=DARK;const e=new Path2D();ell(e,-26,-18,9,15,0);ell(e,26,-18,9,15,0);g.fill(e);g.lineWidth=10;g.lineCap='round';g.strokeStyle=DARK;g.beginPath();g.arc(0,6,42,.2*Math.PI,.8*Math.PI);g.stroke()}},
  {k:'flower',c:'#ff2e74',sil:(()=>{const p=new Path2D();for(let i=0;i<6;i++){const a=i*Math.PI/3;ell(p,Math.cos(a)*44,Math.sin(a)*44,38,24,a)}p.addPath(circ(0,0,30));return p})(),paint(g,c){g.fillStyle=c;g.fill(this.sil);g.fillStyle='#ffd400';g.fill(circ(0,0,27));hl(g,-8,-9,8)}},
  {k:'eye',c:'#16b8f3',sil:P('M-86 0 Q0 -78 86 0 Q0 78 -86 0 Z'),paint(g,c){g.save();g.clip(this.sil);g.fillStyle=c;g.fill(circ(0,0,32));g.fillStyle=DARK;g.fill(circ(0,0,15));g.fillStyle='#fff';g.fill(circ(-9,-10,7));g.restore();g.lineWidth=6;g.strokeStyle=DARK;g.stroke(this.sil)}},
  {k:'drip',c:'#36d17a',sil:P('M-72 -38 Q-72 -78 -30 -78 L36 -78 Q74 -78 74 -38 L74 14 Q74 32 60 32 Q48 32 48 48 L48 64 Q48 78 36 78 Q24 78 24 64 L24 42 Q24 30 12 30 Q0 30 0 42 L0 70 Q0 82 -12 82 Q-24 82 -24 70 L-24 40 Q-24 28 -36 28 Q-48 28 -48 40 L-48 48 Q-48 60 -60 60 Q-72 60 -72 48 Z'),paint(g,c){g.fillStyle=c;g.fill(this.sil);hl(g,-44,-52,11)}},
  {k:'wow',c:'#ffd400',sil:starP(86,66,14),paint(g,c){g.fillStyle=c;g.fill(this.sil);g.lineWidth=5;g.strokeStyle=DARK;g.stroke(this.sil);g.save();g.rotate(-.14);g.fillStyle=DARK;g.font='900 34px Unbounded, Rubik, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('ОГО!',0,3);g.restore()}},
  {k:'check',c:'#ffffff',sil:circ(0,0,78),paint(g,c){g.save();g.clip(this.sil);g.fillStyle=c;g.fillRect(-80,-80,160,160);g.fillStyle=DARK;for(let i=0;i<6;i++)for(let j=0;j<6;j++)if((i+j)%2)g.fillRect(-78+i*26,-78+j*26,26,26);g.restore();g.lineWidth=6;g.strokeStyle=DARK;g.stroke(this.sil)}},
  {k:'cloud',c:'#8fd3ff',sil:(()=>{const p=new Path2D();[[-40,12,36],[6,-18,46],[46,14,34],[-62,32,24],[64,34,22]].forEach(([x,y,r])=>p.addPath(circ(x,y,r)));p.rect(-62,20,126,36);return p})(),paint(g,c){g.fillStyle=c;g.fill(this.sil);hl(g,-8,-36,13)}},
  {k:'planet',c:'#7b5cff',sil:(()=>{const p=circ(0,0,56);ell(p,0,0,96,32,-.35);return p})(),paint(g,c){const ring=(a,b)=>{g.save();g.rotate(-.35);g.lineWidth=12;g.strokeStyle='#ffd400';g.beginPath();g.ellipse(0,0,80,22,0,a,b);g.stroke();g.restore()};ring(Math.PI,TAU);g.fillStyle=c;g.fill(circ(0,0,52));hl(g,-18,-22,13);ring(0,Math.PI)}}
];
const SK=Object.fromEntries(STK.map(s=>[s.k,s]));
const drawSticker=(g,k,c)=>{const s=SK[k]||STK[0];g.save();g.lineJoin='round';g.lineWidth=22;g.strokeStyle='rgba(0,0,0,.16)';g.stroke(s.sil);g.lineWidth=16;g.strokeStyle='#fff';g.stroke(s.sil);g.fillStyle='#fff';g.fill(s.sil);s.paint(g,c);g.restore()};

/* ---------- brushes ---------- */
const CONF=['#ff2e74','#ffd400','#16b8f3','#36d17a','#7b5cff','#ff6a00'];
const midP=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const fillDot=(g,p,r,c)=>{g.fillStyle=c;g.fill(circ(p.x,p.y,r))};
const quad=(g,s,p,w,c)=>{const m=midP(s.last,p);g.lineCap=g.lineJoin='round';g.lineWidth=w;g.strokeStyle=c;g.beginPath();g.moveTo(s.mid.x,s.mid.y);g.quadraticCurveTo(s.last.x,s.last.y,m.x,m.y);g.stroke()};
const lineTo=(g,a,b,w,c)=>{g.lineCap='round';g.lineWidth=w;g.strokeStyle=c;g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke()};
function walk(s,p,step,fn){const a=s.wp,dx=p.x-a.x,dy=p.y-a.y,len=Math.hypot(dx,dy);if(!len)return;let t=step-s.acc;while(t<=len){fn({x:a.x+dx*t/len,y:a.y+dy*t/len});t+=step}s.acc=len-(t-step);s.wp=p}
const nib=(g,a,b,w,ang,c)=>{const nx=Math.cos(ang)*w/2,ny=Math.sin(ang)*w/2;g.fillStyle=g.strokeStyle=c;g.lineWidth=1.2;g.beginPath();g.moveTo(a.x+nx,a.y+ny);g.lineTo(b.x+nx,b.y+ny);g.lineTo(b.x-nx,b.y-ny);g.lineTo(a.x-nx,a.y-ny);g.closePath();g.fill();g.stroke()};
const spray=(g,q,s)=>{const R=s.size*1.3,n=Math.round(6+s.size*.7);g.fillStyle=s.color;for(let i=0;i<n;i++){const a=Math.random()*TAU,r=R*Math.sqrt(Math.random());g.globalAlpha=.5+Math.random()*.5;g.beginPath();g.arc(q.x+Math.cos(a)*r,q.y+Math.sin(a)*r,.5+Math.random()*(s.size*.05+.7),0,TAU);g.fill()}g.globalAlpha=1};
const drip=(g,q,s)=>{const len=s.size*(1.5+Math.random()*5),w=s.size*(.35+Math.random()*.2);lineTo(g,q,{x:q.x,y:q.y+len},w*.7,s.color);fillDot(g,{x:q.x,y:q.y+len},w*.55,s.color)};
const conf=(g,q,s)=>{const z=s.size*(.5+Math.random()*.7)+3,r=Math.random();g.save();g.translate(q.x+(Math.random()-.5)*s.size,q.y+(Math.random()-.5)*s.size);g.rotate(Math.random()*TAU);g.fillStyle=CONF[(Math.random()*CONF.length)|0];if(r<.33)g.fill(starP(z,z*.45,5));else if(r<.66)g.fill(circ(0,0,z*.6));else g.fillRect(-z*.6,-z*.25,z*1.2,z*.5);g.restore()};
const BR={
  round:{n:'Обычная',seg(L,s,p){quad(L.b,s,p,s.size,s.color)}},
  marker:{n:'Маркер',alpha:.55,start(L,s,p){nib(L.b,p,p,s.size*1.3,-.5,s.color)},seg(L,s,p){walk(s,p,1.5,q=>{nib(L.b,s.np,q,s.size*1.3,-.5,s.color);s.np=q})}},
  spray:{n:'Баллончик',start(L,s,p){spray(L.b,p,s)},seg(L,s,p){walk(s,p,3,q=>spray(L.b,q,s))}},
  neon:{n:'Неон',glow:1.4,start(L,s,p){fillDot(L.b,p,s.size/2,s.color);fillDot(L.t,p,Math.max(.8,s.size*.16),'#fff')},seg(L,s,p){quad(L.b,s,p,s.size,s.color);quad(L.t,s,p,Math.max(1.5,s.size*.32),'#ffffff')}},
  calli:{n:'Перо',start(L,s,p){nib(L.b,p,p,s.size,-.78,s.color)},seg(L,s,p){walk(s,p,1,q=>{nib(L.b,s.np,q,s.size,-.78,s.color);s.np=q})}},
  stitch:{n:'Стежки',start(){},seg(L,s,p){const per=s.size*1.6+8,on=per*.6;walk(s,p,1,q=>{s.ph=(s.ph+1)%per;if(s.ph<on)lineTo(L.b,s.np,q,Math.max(2.5,s.size*.45),s.color);s.np=q})}},
  rainbow:{n:'Радуга',col:s=>`hsl(${Math.round(s.dist*.9)%360} 90% 55%)`,start(L,s,p){fillDot(L.b,p,s.size/2,this.col(s))},seg(L,s,p){quad(L.b,s,p,s.size,this.col(s))}},
  drip:{n:'Подтёки',seg(L,s,p){quad(L.b,s,p,s.size,s.color);walk(s,p,6,q=>{if(Math.random()<.08)drip(L.b,q,s)})}},
  confetti:{n:'Конфетти',start(L,s,p){conf(L.b,p,s)},seg(L,s,p){walk(s,p,s.size*1.5+8,q=>conf(L.b,q,s))}}
};
const startBrush=(L,s,p)=>{const b=BR[s.brush];b.start?b.start(L,s,p):fillDot(L.b,p,s.size/2,s.color)};
const newStroke=(brush,p,color,size)=>({brush,color,size,last:p,mid:p,wp:p,np:p,acc:0,ph:0,dist:0});
const stepStroke=(L,s,p)=>{BR[s.brush].seg(L,s,p);s.dist+=Math.hypot(p.x-s.last.x,p.y-s.last.y);s.mid=midP(s.last,p);s.last=p};
const SL={b:mkC(S*PS,S*PS).getContext('2d'),t:mkC(S*PS,S*PS).getContext('2d')};
const clearSL=()=>[SL.b,SL.t].forEach(g=>{g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;g.clearRect(0,0,S*PS,S*PS);g.setTransform(PS,0,0,PS,0,0)});
clearSL();
const compStroke=(g,s,L,w,h,blurK)=>{const b=BR[s.brush];g.save();g.globalAlpha=b.alpha||1;if(b.glow){g.shadowColor=s.color;g.shadowBlur=s.size*b.glow*blurK}g.drawImage(L.b.canvas,0,0,w,h);g.restore();g.drawImage(L.t.canvas,0,0,w,h)};
function brushThumb(id){const W=150,H=54,c=mkC(W,H),g=c.getContext('2d'),T={b:mkC(W,H).getContext('2d'),t:mkC(W,H).getContext('2d')};
  g.fillStyle='#ffffff';g.fillRect(0,0,W,H);const pts=[];for(let x=16;x<=134;x+=3)pts.push({x,y:25+Math.sin(x/15)*10});
  const s=newStroke(id,pts[0],'#ff2e74',8);startBrush(T,s,pts[0]);pts.slice(1).forEach(p=>stepStroke(T,s,p));BR[id].seg(T,s,s.last);compStroke(g,s,T,W,H,1);return c.toDataURL()}

/* ---------- state ---------- */
const FONTS={'Unbounded':900,'Russo One':400,'Caveat':700,'Pacifico':400,'Press Start 2P':400,'Rubik Mono One':400};
const SW=['#141414','#ffffff','#ff2e74','#ff6a00','#ffd400','#c8f560','#36d17a','#0f5c4a','#16b8f3','#2340d8','#7b5cff','#f6c1d1','#b06b3c','#9aa0a6'];
const st={mode:'2d',prod:'tee',side:'front',tool:'select',brush:'round',color:'#ff2e74',size:12,showPrint:true,
  colors:Object.fromEntries(Object.keys(PRODS).map(p=>[p,{...PRODS[p].colors}])),
  types:{tee:'classic',hoodie:'hoodie',sneaker:'low'},sizes:{tee:'M',hoodie:'M',sneaker:'42'},
  photo:{src:null,tol:40,cut:true,shade:true}};
const views={},VALID=new Set(Object.entries(PRODS).flatMap(([p,o])=>o.sides.map(s=>p+'-'+s[0])));
let sel=null,drag=null,stroke=null,css=300,DL=null,saveT=0,raf=0,MY=[],v3,dirty3=true;
const vkey=()=>st.prod+'-'+st.side;
function def(){if(st.prod==='photo')return PHOTO_DEF;const t=st.types[st.prod],k=`${st.prod}-${t}-${st.side}`;return DC[k]||(DC[k]=mk(SPEC[st.prod](t,st.side)))}
const view=(k=vkey())=>{if(!views[k]){views[k]={objs:[],paint:mkC(S*PS,S*PS),paintURL:null,hist:[],fut:[],tok:0};views[k].hist.push(snap(views[k],k))}return views[k]};
function snap(v,k){return{c:{...st.colors[k.split('-')[0]]},o:JSON.stringify(v.objs),p:v.paintURL}}
function setPaint(v,url){const g=v.paint.getContext('2d');g.clearRect(0,0,S*PS,S*PS);v.paintURL=url||null;const t=++v.tok;if(url){const im=new Image();im.onload=()=>{if(t!==v.tok)return;g.clearRect(0,0,S*PS,S*PS);g.drawImage(im,0,0);req()};im.src=url}}
function commit(){dirty3=true;const v=view();v.hist.push(snap(v,vkey()));if(v.hist.length>40)v.hist.shift();v.fut=[];save();syncUI()}
function restore(s){dirty3=true;const v=view();st.colors[st.prod]={...s.c};v.objs=JSON.parse(s.o);sel=null;setPaint(v,s.p);save();syncUI();req()}
function undo(){const v=view();if(v.hist.length<2)return;v.fut.push(v.hist.pop());restore(v.hist[v.hist.length-1])}
function redo(){const v=view();if(!v.fut.length)return;const s=v.fut.pop();v.hist.push(s);restore(s)}
const serialize=()=>({v:1,mode:st.mode,prod:st.prod,side:st.side,color:st.color,size:st.size,brush:st.brush,pa:st.showPrint,colors:st.colors,types:st.types,sizes:st.sizes,photo:st.photo,
  views:Object.fromEntries(Object.entries(views).map(([k,v])=>[k,{o:v.objs,p:v.paintURL}]))});
function save(){clearTimeout(saveT);saveT=setTimeout(()=>{try{localStorage.setItem(KEY,JSON.stringify(serialize()))}catch(e){toast('Автосохранение не влезло в память браузера. Сохрани картинку через «Экспорт».')}},400)}

/* ---------- image utilities ---------- */
function readImage(f,cb){if(!f||!/^image\//.test(f.type)){toast('Нужен файл-картинка: PNG, JPG или WebP');return}const r=new FileReader();r.onload=()=>{const im=new Image();im.onload=()=>cb(im);im.onerror=()=>toast('Не удалось открыть эту картинку');im.src=r.result};r.readAsDataURL(f)}
const scaled=(im,max)=>{const w=im.naturalWidth||im.width,h=im.naturalHeight||im.height,sc=Math.min(1,max/Math.max(w,h)),c=mkC(w*sc,h*sc);c.getContext('2d').drawImage(im,0,0,c.width,c.height);return c};
function floodBg(d,w,h,r,tol){
  const bg=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;if(x<r.x0||x>r.x1||y<r.y0||y>r.y1||d[i*4+3]<16)bg[i]=1}
  const R=[],G=[],B=[],take=i=>{if(d[i*4+3]>=16){R.push(d[i*4]);G.push(d[i*4+1]);B.push(d[i*4+2])}};
  for(let x=r.x0;x<=r.x1;x++){take(r.y0*w+x);take(r.y1*w+x)}for(let y=r.y0;y<=r.y1;y++){take(y*w+r.x0);take(y*w+r.x1)}
  if(!R.length)return bg;
  const med=a=>a.sort((p,q)=>p-q)[a.length>>1],br=med(R),bgc=med(G),bb=med(B),T=(tol*1.7)**2,stack=[];
  const seed=i=>{if(bg[i])return;const j=i*4,a=d[j]-br,b=d[j+1]-bgc,c=d[j+2]-bb;if(a*a+b*b+c*c<T){bg[i]=1;stack.push(i)}};
  for(let x=r.x0;x<=r.x1;x++){seed(r.y0*w+x);seed(r.y1*w+x)}for(let y=r.y0;y<=r.y1;y++){seed(y*w+r.x0);seed(y*w+r.x1)}
  while(stack.length){const i=stack.pop(),x=i%w,y=(i/w)|0;if(x>r.x0)seed(i-1);if(x<r.x1)seed(i+1);if(y>r.y0)seed(i-w);if(y<r.y1)seed(i+w)}
  const out=bg.slice();for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;if(!bg[i]&&(bg[i-1]||bg[i+1]||bg[i-w]||bg[i+w]))out[i]=1}
  return out;
}
function cutBg(c,tol){const g=c.getContext('2d',{willReadFrequently:true}),id=g.getImageData(0,0,c.width,c.height),bg=floodBg(id.data,c.width,c.height,{x0:0,y0:0,x1:c.width-1,y1:c.height-1},tol);for(let i=0;i<bg.length;i++)if(bg[i])id.data[i*4+3]=0;g.putImageData(id,0,0);return c}
function trim(c){const d=c.getContext('2d',{willReadFrequently:true}).getImageData(0,0,c.width,c.height).data;let x0=c.width,y0=c.height,x1=-1,y1=-1;for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++)if(d[(y*c.width+x)*4+3]>20){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}
  if(x1<0)return null;const o=mkC(x1-x0+1,y1-y0+1);o.getContext('2d').drawImage(c,-x0,-y0);return o}
function dieCut(src,pad){const w=src.width+pad*2,h=src.height+pad*2,sil=(r,col)=>{const c=mkC(w,h),g=c.getContext('2d');for(let a=0;a<20;a++){const t=a/20*TAU;g.drawImage(src,pad+Math.cos(t)*r,pad+Math.sin(t)*r)}g.globalCompositeOperation='source-in';g.fillStyle=col;g.fillRect(0,0,w,h);return c};
  const o=mkC(w,h),g=o.getContext('2d');g.drawImage(sil(pad,'rgba(0,0,0,.18)'),0,0);g.drawImage(sil(pad-2,'#ffffff'),0,0);g.drawImage(src,pad,pad);return o}

/* ---------- own photo ---------- */
const PH={img:null,fit:null,bg:null,mask:null,shade:null,cut:null,sh:null,tintC:null,tintKey:null};
const N=500;
function setPhoto(src){st.photo.src=src;PH.cut=null;if(!src){syncUI();req();return}const im=new Image();im.onload=()=>{PH.img=im;buildPhoto();syncUI();req()};im.src=src}
function buildPhoto(){
  const im=PH.img;if(!im)return;
  const sc=Math.min(900/im.width,900/im.height),w=im.width*sc,h=im.height*sc,fit={x:(S-w)/2,y:(S-h)/2,w,h},f=N/S;PH.fit=fit;
  const a=mkC(N,N),ag=a.getContext('2d',{willReadFrequently:true});ag.drawImage(im,fit.x*f,fit.y*f,w*f,h*f);
  const d=ag.getImageData(0,0,N,N).data,r={x0:Math.ceil(fit.x*f),y0:Math.ceil(fit.y*f),x1:Math.floor((fit.x+w)*f)-1,y1:Math.floor((fit.y+h)*f)-1};
  let bg;if(st.photo.cut)bg=floodBg(d,N,N,r,st.photo.tol);else{bg=new Uint8Array(N*N);for(let y=0;y<N;y++)for(let x=0;x<N;x++){const i=y*N+x;if(x<r.x0||x>r.x1||y<r.y0||y>r.y1||d[i*4+3]<16)bg[i]=1}}
  PH.bg=bg;
  const hist=new Uint32Array(256);let cnt=0;for(let i=0;i<N*N;i++)if(!bg[i]){hist[(d[i*4]*.299+d[i*4+1]*.587+d[i*4+2]*.114)|0]++;cnt++}
  let acc=0,ref=255;for(let v=0;v<256;v++){acc+=hist[v];if(acc>=cnt*.9){ref=v;break}}ref=Math.max(48,ref);
  const mk1=ag.createImageData(N,N),sh=ag.createImageData(N,N);
  for(let i=0;i<N*N;i++){if(bg[i])continue;const j=i*4;mk1.data[j]=mk1.data[j+1]=mk1.data[j+2]=mk1.data[j+3]=255;const v=Math.round(Math.min(1,(d[j]*.299+d[j+1]*.587+d[j+2]*.114)/ref)**.85*255);sh.data[j]=sh.data[j+1]=sh.data[j+2]=v;sh.data[j+3]=255}
  const up=img=>{const s=mkC(N,N);s.getContext('2d').putImageData(img,0,0);const c=mkC(S*PS,S*PS),g=c.getContext('2d');g.imageSmoothingQuality='high';g.drawImage(s,0,0,S*PS,S*PS);return c};
  PH.mask=up(mk1);PH.shade=up(sh);
  const cut=mkC(S*PS,S*PS),cg=cut.getContext('2d');cg.drawImage(im,fit.x*PS,fit.y*PS,w*PS,h*PS);cg.globalCompositeOperation='destination-in';cg.drawImage(PH.mask,0,0);PH.cut=cut;
  const shc=mkC(S*PS,S*PS),sg=shc.getContext('2d');sg.shadowColor='rgba(0,0,0,.4)';sg.shadowBlur=22;sg.shadowOffsetX=S*PS+10;sg.shadowOffsetY=16;sg.drawImage(PH.mask,-S*PS,0);PH.sh=shc;
  PH.tintKey=null;
}
const inPhoto=p=>{if(!PH.bg)return false;const x=(p.x*N/S)|0,y=(p.y*N/S)|0;return x>=0&&y>=0&&x<N&&y<N&&!PH.bg[y*N+x]};
function ensureTint(t){if(PH.tintKey===t)return;const c=PH.tintC||mkC(S*PS,S*PS),g=c.getContext('2d');g.globalCompositeOperation='source-over';g.clearRect(0,0,c.width,c.height);g.fillStyle=t;g.fillRect(0,0,c.width,c.height);g.globalCompositeOperation='destination-in';g.drawImage(PH.mask,0,0);PH.tintC=c;PH.tintKey=t}
function photoFile(f){readImage(f,im=>{const png=f.type==='image/png',c=scaled(im,png?900:1100);setPhoto(png?c.toDataURL('image/png'):c.toDataURL('image/jpeg',.88));save()})}

/* ---------- objects ---------- */
const imgs=new Map();
const getImg=src=>{let im=imgs.get(src);if(!im){im=new Image();im.onload=()=>{dirty3=true;req()};im.src=src;imgs.set(src,im)}return im};
const fontStr=o=>`${FONTS[o.font]||400} 80px "${o.font}", Rubik, sans-serif`;
function size(o){if(o.t==='st')return[200,200];if(o.t==='im')return[o.w,o.h];hit.font=fontStr(o);const ls=String(o.txt).split('\n');return[Math.max(60,...ls.map(l=>hit.measureText(l).width))+24,ls.length*92+12]}
function drawObj(g,o){g.save();g.translate(o.x,o.y);g.rotate(o.r);g.scale(o.f?-o.s:o.s,o.s);
  if(o.t==='st')drawSticker(g,o.k,o.c);
  else if(o.t==='im'){const im=getImg(o.src);if(im.complete&&im.naturalWidth)g.drawImage(im,-o.w/2,-o.h/2,o.w,o.h)}
  else{g.font=fontStr(o);g.textAlign='center';g.textBaseline='middle';const ls=String(o.txt).split('\n'),y0=-(ls.length-1)*46;
    ls.forEach((l,i)=>{if(o.ol){g.lineJoin='round';g.lineWidth=14;g.strokeStyle=o.c.toLowerCase()==='#ffffff'?DARK:'#ffffff';g.strokeText(l,0,y0+i*92)}g.fillStyle=o.c;g.fillText(l,0,y0+i*92)})}
  g.restore()}
const local=(o,p)=>{const dx=p.x-o.x,dy=p.y-o.y,c=Math.cos(-o.r),s=Math.sin(-o.r);return[dx*c-dy*s,dx*s+dy*c]};
function objAt(p,side){const os=view(side?st.prod+'-'+side:undefined).objs;for(let i=os.length-1;i>=0;i--){const o=os[i],[w,h]=size(o),[lx,ly]=local(o,p);if(Math.abs(lx)<=w*o.s/2+6&&Math.abs(ly)<=h*o.s/2+6)return o}return null}
function frame(o){const u=S/css,[w,h]=size(o);return{u,W:w*o.s/2+8*u,H:h*o.s/2+8*u}}
function handleAt(o,p){const{u,W,H}=frame(o),[lx,ly]=local(o,p),R=22*u,near=(x,y)=>Math.hypot(lx-x,ly-y)<R;if(near(-W,-H))return'del';if(near(W,H))return'scale';if(near(0,-H-28*u))return'rot';return null}
function drawSel(g,o){const{u,W,H}=frame(o);g.save();g.translate(o.x,o.y);g.rotate(o.r);
  g.lineWidth=3*u;g.strokeStyle='rgba(0,0,0,.45)';g.strokeRect(-W,-H,2*W,2*H);
  g.lineWidth=1.6*u;g.setLineDash([6*u,5*u]);g.strokeStyle='#fff';g.strokeRect(-W,-H,2*W,2*H);g.setLineDash([]);
  g.beginPath();g.moveTo(0,-H);g.lineTo(0,-H-28*u);g.stroke();
  const dot=(x,y,f,s)=>{g.beginPath();g.arc(x,y,12*u,0,TAU);g.fillStyle=f;g.fill();g.lineWidth=2.5*u;g.strokeStyle=s;g.stroke()};
  dot(W,H,'#fff','#ff2e74');g.lineWidth=2*u;g.strokeStyle='#ff2e74';g.beginPath();g.moveTo(W-5*u,H-5*u);g.lineTo(W+5*u,H+5*u);g.stroke();
  dot(0,-H-28*u,'#fff',DARK);g.lineWidth=2*u;g.strokeStyle=DARK;g.beginPath();g.arc(0,-H-28*u,5.5*u,-.2*Math.PI,1.3*Math.PI);g.stroke();
  dot(-W,-H,'#ff2e74','#fff');g.lineWidth=2.4*u;g.strokeStyle='#fff';g.beginPath();g.moveTo(-W-4.5*u,-H-4.5*u);g.lineTo(-W+4.5*u,-H+4.5*u);g.moveTo(-W+4.5*u,-H-4.5*u);g.lineTo(-W-4.5*u,-H+4.5*u);g.stroke();
  g.restore()}
function partAt(p){const d=def(),x=d.mirror?S-p.x:p.x;for(let i=d.parts.length-1;i>=0;i--){const q=d.parts[i];if(hit.isPointInPath(q.path,x,p.y))return q.nofill?d.parts.find(r=>r.id===q.key)||q:q}return null}
const center=()=>{const d=def();if(d.photo&&PH.fit)return{x:PH.fit.x+PH.fit.w/2,y:PH.fit.y+PH.fit.h*.42};return d.pa?{x:d.pa.x+d.pa.w/2,y:d.pa.y+d.pa.h/2}:d.ctr};
function addObj(o){view().objs.push(o);sel=o;setTool('select');commit();req()}
const placeImg=(src,w,h)=>{const c=center();addObj({t:'im',src,w,h,x:c.x,y:c.y,s:Math.min(1,240/Math.max(w,h)),r:0,f:false})};

/* ---------- render ---------- */
function drawDesign(g,k){const v=view();g.drawImage(v.paint,0,0,S,S);if(stroke)compStroke(g,stroke,SL,S,S,k);v.objs.forEach(o=>drawObj(g,o))}
function drawLabel(g,x,y,t){g.save();g.fillStyle='#ffffff';g.strokeStyle='rgba(0,0,0,.25)';g.lineWidth=1.5;g.beginPath();g.roundRect?g.roundRect(x-24,y-13,48,26,5):g.rect(x-24,y-13,48,26);g.fill();g.stroke();g.fillStyle=DARK;g.font='700 15px Rubik, sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText(t,x,y+1);g.restore()}
function renderTo(g,k,o={}){
  const d=def();if(d.photo)return renderPhoto(g,k,o);
  const cols=st.colors[st.prod],B=()=>g.setTransform(k,0,0,k,0,0),G=()=>d.mirror?g.setTransform(-k,0,0,k,S*k,0):B();
  if(!o.flat){G();g.save();g.translate(d.mirror?-10:10,16);g.fillStyle='rgba(0,0,0,.3)';g.fill(d.clip);g.restore()}
  for(const p of d.parts){g.fillStyle=p.dark?mix(cols[p.key],p.dark):cols[p.key];g.fill(p.path)}
  if(d.label){B();drawLabel(g,d.mirror?S-d.label.x:d.label.x,d.label.y,st.sizes[st.prod])}
  G();g.save();g.clip(d.clip);B();drawDesign(g,k);if(!o.flat){G();d.shade(g)}g.restore();
  G();g.save();g.lineJoin='round';g.lineWidth=2.4;g.strokeStyle=o.flat?'rgba(0,0,0,.2)':'rgba(0,0,0,.34)';d.parts.forEach(p=>g.stroke(p.path));d.detail(g,cols);g.restore();
  B();
  if(o.ui&&d.pa&&st.showPrint){const u=S/css,a=d.pa;g.save();g.lineWidth=1.6*u;g.setLineDash([8*u,6*u]);g.strokeStyle='rgba(255,46,116,.95)';g.strokeRect(a.x,a.y,a.w,a.h);g.setLineDash([]);g.font=`500 ${13*u}px Rubik, sans-serif`;g.fillStyle='#ff2e74';g.fillText('зона печати',a.x,a.y-7*u);g.restore()}
  if((o.ui||o.sel)&&sel)drawSel(g,sel);
}
function renderPhoto(g,k,o){
  const B=()=>g.setTransform(k,0,0,k,0,0);B();if(!PH.cut)return;
  if(st.photo.cut)g.drawImage(PH.sh,0,0,S,S);
  g.drawImage(PH.cut,0,0,S,S);
  const t=st.colors.photo.tint;if(t&&t.toLowerCase()!=='#ffffff'){ensureTint(t);g.save();g.globalCompositeOperation='multiply';g.drawImage(PH.tintC,0,0,S,S);g.restore()}
  const W=g.canvas.width,H=g.canvas.height,sfx=o.ui?'':'x',D=lay('D'+sfx,W,H),dg=D.getContext('2d');
  dg.setTransform(1,0,0,1,0,0);dg.globalCompositeOperation='source-over';dg.clearRect(0,0,W,H);dg.setTransform(k,0,0,k,0,0);drawDesign(dg,k);
  dg.globalCompositeOperation='destination-in';dg.drawImage(PH.mask,0,0,S,S);
  if(st.photo.shade){const E=lay('E'+sfx,W,H),eg=E.getContext('2d');eg.setTransform(1,0,0,1,0,0);eg.clearRect(0,0,W,H);eg.drawImage(D,0,0);dg.setTransform(k,0,0,k,0,0);dg.globalCompositeOperation='multiply';dg.drawImage(PH.shade,0,0,S,S);dg.globalCompositeOperation='destination-in';dg.setTransform(1,0,0,1,0,0);dg.drawImage(E,0,0)}
  dg.globalCompositeOperation='source-over';g.setTransform(1,0,0,1,0,0);g.drawImage(D,0,0);B();
  if(o.ui&&sel)drawSel(g,sel);
}
/* ---------- 3D view ---------- */
const glc=$('#gl'),texC=[mkC(1024,1024),mkC(1024,1024)],dil=mkC(1024,1024);
const PROF={tee:{D1:40,H1:24,D2:280,H2:105},hoodie:{D1:46,H1:28,D2:300,H2:118},sneaker:{D1:60,H1:42,D2:170,H2:78}};
const is3d=()=>st.mode==='3d'&&!!v3&&st.prod!=='photo';
const defFor=side=>{const keep=st.side;st.side=side;const d=def();st.side=keep;return d};
function texFor(i){
  const side=PRODS[st.prod].sides[i][0],keep=st.side,c=texC[i],g=c.getContext('2d');
  st.side=side;g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,1024,1024);
  if(st.prod!=='sneaker'){const od=defFor(PRODS[st.prod].sides[1-i][0]),cols=st.colors[st.prod];g.setTransform(1024/S,0,0,1024/S,0,0);od.parts.forEach(q=>{g.fillStyle=q.dark?mix(cols[q.key],q.dark):cols[q.key];g.fill(q.path)});g.setTransform(1,0,0,1,0,0)}
  renderTo(g,1024/S,{flat:true,sel:side===keep&&st.tool==='select'});st.side=keep;
  const dg=dil.getContext('2d');dg.clearRect(0,0,1024,1024);dg.drawImage(c,0,0);
  g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='destination-over';for(const r of [4,12])for(let a=0;a<8;a++)g.drawImage(dil,Math.cos(a*Math.PI/4)*r,Math.sin(a*Math.PI/4)*r);g.globalCompositeOperation='source-over';
  v3.setTexture(i,c);
}
function render3d(){
  const sides=PRODS[st.prod].sides;
  v3.setModel(st.prod+'-'+st.types[st.prod],join([defFor(sides[0][0]).clip,defFor(sides[1][0]).clip]),PROF[st.prod]);
  if(dirty3){texFor(0);texFor(1);dirty3=false}else texFor(sides.findIndex(x=>x[0]===st.side));
  v3.render();
}
function init3d(){
  if(v3!==undefined)return;
  try{v3=window.View3D?window.View3D(glc,{
    down(hit){if(!hit||(st.prod==='photo'))return false;const side=PRODS[st.prod].sides[hit.side][0],p={x:hit.x,y:hit.y};
      if(side!==st.side){if(st.tool==='select'&&!objAt(p,side))return false;st.side=side;sel=null;dirty3=true;syncUI()}
      return pDown(p)},
    move(hit){if(hit&&PRODS[st.prod].sides[hit.side][0]===st.side)pMove({x:hit.x,y:hit.y})},
    up(){pUp()},changed(){req()}}):null}catch(e){v3=null}
}
function setMode(m){
  if(m==='3d'){init3d();if(!v3){toast('Этот браузер не поддерживает 3D (WebGL)');m='2d'}else if(st.prod==='photo')toast('3D работает для футболок, худи и кроссовок')}
  st.mode=m;dirty3=true;save();syncUI();fit();
}

function render(){if(is3d()){render3d();return}ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cv.width,cv.height);renderTo(ctx,cv.width/S,{ui:true})}
const req=()=>{if(!raf)raf=requestAnimationFrame(()=>{raf=0;render()})};
const stage=$('#stage');
function fit(){const r=stage.getBoundingClientRect(),sz=Math.max(220,Math.floor(Math.min(r.width,r.height)-28)),dpr=Math.min(2,window.devicePixelRatio||1);css=sz;
  cv.style.width=cv.style.height=sz+'px';cv.width=cv.height=Math.round(sz*dpr);
  if(v3){glc.style.width=glc.style.height=sz+'px';v3.resize(Math.round(sz*dpr),Math.round(sz*dpr))}
  render()}
const stageRO=new ResizeObserver(fit);stageRO.observe(stage);

/* ---------- eraser & sample painting ---------- */
function paintSeg(v,a,c,b,color,sz,erase){const g=v.paint.getContext('2d');g.save();g.scale(PS,PS);g.lineCap=g.lineJoin='round';g.lineWidth=sz;g.strokeStyle=color;g.globalCompositeOperation=erase?'destination-out':'source-over';g.beginPath();g.moveTo(a.x,a.y);g.quadraticCurveTo(c.x,c.y,b.x,b.y);g.stroke();g.restore()}
function paintDot(v,p,color,r,erase){const g=v.paint.getContext('2d');g.save();g.scale(PS,PS);g.globalCompositeOperation=erase?'destination-out':'source-over';g.fillStyle=color;g.fill(circ(p.x,p.y,r));g.restore()}

/* ---------- pointer (shared by 2D and 3D) ---------- */
const pt=e=>{const r=cv.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width*S,y:(e.clientY-r.top)/r.height*S}};
function pDown(p){
  const v=view();
  if(st.tool==='brush'){clearSL();stroke=newStroke(st.brush,p,st.color,st.size);startBrush(SL,stroke,p);drag={mode:'brush'};req();return true}
  if(st.tool==='eraser'){drag={mode:'erase',last:p,mid:p};paintDot(v,p,'#000',st.size/2,true);req();return true}
  if(st.tool==='fill'){if(def().photo){if(inPhoto(p)){st.colors.photo.tint=st.color;commit();req()}return true}const q=partAt(p);if(q){st.colors[st.prod][q.key]=st.color;commit();req()}return true}
  if(st.tool==='text'){addObj({t:'tx',txt:'Твой текст',font:'Unbounded',c:st.color,ol:false,x:p.x,y:p.y,s:.5,r:0,f:false});const t=$('#txt');t.focus({preventScroll:true});t.select();return true}
  if(sel){const h=handleAt(sel,p);if(h==='del'){removeSel();return true}if(h){drag={mode:h,o:sel,s0:sel.s,r0:sel.r,a0:Math.atan2(p.y-sel.y,p.x-sel.x),d0:Math.max(1,Math.hypot(p.x-sel.x,p.y-sel.y))};return true}}
  const o=objAt(p);sel=o;if(o)drag={mode:'move',o,dx:p.x-o.x,dy:p.y-o.y,moved:false};syncUI();req();return !!o;
}
function pMove(p){
  if(!drag)return;const d=drag,o=d.o;
  if(d.mode==='brush')stepStroke(SL,stroke,p);
  else if(d.mode==='erase'){const m=midP(d.last,p);paintSeg(view(),d.mid,d.last,m,'#000',st.size,true);d.mid=m;d.last=p}
  else if(d.mode==='move'){o.x=p.x-d.dx;o.y=p.y-d.dy}
  else if(d.mode==='scale'){o.s=Math.min(10,Math.max(.05,d.s0*Math.hypot(p.x-o.x,p.y-o.y)/d.d0))}
  else if(d.mode==='rot'){let r=d.r0+Math.atan2(p.y-o.y,p.x-o.x)-d.a0;const sn=Math.round(r/(Math.PI/12))*Math.PI/12;if(Math.abs(r-sn)<.05)r=sn;o.r=r}
  d.moved=true;req();
}
function pUp(){if(!drag)return;const d=drag;drag=null;const v=view();
  if(d.mode==='brush'){BR[stroke.brush].seg(SL,stroke,stroke.last);const g=v.paint.getContext('2d');g.save();g.setTransform(1,0,0,1,0,0);compStroke(g,stroke,SL,S*PS,S*PS,PS);g.restore();stroke=null;clearSL();v.paintURL=v.paint.toDataURL();commit();req()}
  else if(d.mode==='erase'){paintSeg(v,d.mid,d.last,d.last,'#000',st.size,true);v.paintURL=v.paint.toDataURL();commit();req()}
  else if(d.moved)commit()}
cv.addEventListener('pointerdown',e=>{if(st.prod==='photo'&&!PH.cut)return;cv.setPointerCapture(e.pointerId);pDown(pt(e))});
cv.addEventListener('pointermove',e=>{if(drag)pMove(pt(e))});
cv.addEventListener('pointerup',pUp);cv.addEventListener('pointercancel',pUp);

/* ---------- UI ---------- */
const TOOLS=[['select','Выбор','<path d="M5 3l14 8-6 2-2 6z"/>'],['brush','Кисть','<path d="M18.5 3.5 21 6 11 16l-2.5-2.5z"/><path d="M8.5 13.5C6 13.5 5 15 5 17s-1 3-2 3c4 1 8 0 8-3.5"/>'],['eraser','Ластик','<path d="m16 3 5 5-11 11H5l-3-3z"/><path d="m9 10 5 5M10 19h11"/>'],['fill','Заливка','<path d="m5 11 7-7 7 7-7 7z"/><path d="M19 15s2 2.4 2 3.8a2 2 0 0 1-4 0c0-1.4 2-3.8 2-3.8z"/>'],['text','Текст','<path d="M5 5h14M12 5v14M9 19h6"/>'],['sticker','Наклейки','<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5l-5.3 2.9 1.2-6-4.5-4.1 6-.7z"/>'],['image','Картинка','<path d="M3 5h18v14H3z"/><path d="m3 16 5-5 4 4 3-3 6 6"/><circle cx="16" cy="9" r="1.5"/>']];
const HINTS={select:'Тащи объект. Угол меняет размер, кружок сверху поворачивает.',brush:'Рисуй прямо по вещи: за её краями краска не видна.',eraser:'Ластик стирает только то, что нарисовано кистью.',fill:'Нажми на часть вещи, чтобы покрасить её выбранным цветом.',text:'Нажми на вещь там, где нужна надпись.',sticker:'Выбери наклейку в панели или загрузи свою.',image:'Загрузи картинку в панели или перетащи файл прямо сюда.'};
$('#tools').innerHTML=TOOLS.map(([id,n,ic])=>`<button data-t="${id}" aria-pressed="false"><svg class="i" viewBox="0 0 24 24">${ic}</svg>${n}</button>`).join('');
$('#sw').innerHTML=SW.map(c=>`<button data-c="${c}" style="background:${c}" aria-label="Цвет ${c}"></button>`).join('')+'<label class="cc" title="Свой цвет"><input type="color" id="cc" aria-label="Свой цвет"></label>';
$('#font').innerHTML=Object.keys(FONTS).map(f=>`<option value="${f}" style="font-family:'${f}'">${f}</option>`).join('');
function thumbs(){
  $('#stk').innerHTML=STK.map(s=>{const c=mkC(144,144),g=c.getContext('2d');g.translate(72,72);g.scale(.66,.66);drawSticker(g,s.k,s.c);return`<button data-k="${s.k}" aria-label="Наклейка"><img alt="" src="${c.toDataURL()}"></button>`}).join('');
  $('#brs').innerHTML=Object.entries(BR).map(([id,b])=>`<button data-b="${id}"><img alt="" src="${brushThumb(id)}">${b.n}</button>`).join('');
}
function renderMy(){
  const box=$('#my');box.innerHTML='<label class="add" for="myFile">+<span>Загрузить</span></label>';
  MY.forEach(m=>{const w=document.createElement('div');w.className='mys';const b=document.createElement('button');b.dataset.my=m.id;b.setAttribute('aria-label','Моя наклейка');const im=document.createElement('img');im.alt='';im.src=m.src;b.append(im);const x=document.createElement('button');x.className='rm';x.dataset.rm=m.id;x.setAttribute('aria-label','Удалить наклейку');x.textContent='×';w.append(b,x);box.append(w)});
}
const saveMy=()=>{try{localStorage.setItem(SKEY,JSON.stringify(MY))}catch(e){toast('Наклейка не влезла в память браузера. Удали пару старых.')}};
function makeSticker(f){readImage(f,im=>{let c=scaled(im,600);if($('#myBg').checked)c=cutBg(c,38);c=trim(c);if(!c){toast('После вырезания ничего не осталось. Попробуй без «Убрать фон».');return}
  c=scaled(c,360);if($('#myOl').checked)c=dieCut(c,12);const src=c.toDataURL('image/png');MY.unshift({id:Date.now().toString(36),src,w:c.width,h:c.height});MY=MY.slice(0,24);saveMy();renderMy();placeImg(src,c.width,c.height)})}
function setTool(t){st.tool=t;if(t!=='select')sel=null;syncUI();req()}
function setColor(c,final){st.color=c;if(sel&&sel.t!=='im'){sel.c=c;if(final)commit()}syncUI();req()}
function removeSel(){if(!sel)return;const v=view();v.objs=v.objs.filter(o=>o!==sel);sel=null;commit();req()}
function syncUI(){
  const pr=PRODS[st.prod],v=view(),d=def(),t=st.tool,show=(id,on)=>{$(id).hidden=!on},photo=st.prod==='photo';
  $$('#prods button').forEach(b=>b.classList.toggle('on',b.dataset.p===st.prod));
  $('#sides').hidden=pr.sides.length<2;
  $$('#sides button').forEach((b,i)=>{const s=pr.sides[i];if(!s)return;b.textContent=s[1];b.classList.toggle('on',s[0]===st.side)});
  $$('#tools button').forEach(b=>{const on=b.dataset.t===t;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});
  show('#secItem',!photo);show('#secPhoto',photo&&!!st.photo.src);show('#phEmpty',photo&&!st.photo.src);
  if(!photo){$('#types').innerHTML=Object.entries(pr.types).map(([k,n])=>`<button data-type="${k}" class="${k===st.types[st.prod]?'on':''}">${n}</button>`).join('');
    $('#sizes').innerHTML=pr.sizes.map(s=>`<button data-size="${s}" class="${s===st.sizes[st.prod]?'on':''}">${s}</button>`).join('');$('#sizeTxt').textContent=st.prod==='sneaker'?'EU':''}
  if(photo){$('#phCut').checked=st.photo.cut;$('#phShade').checked=st.photo.shade;$('#tol').value=st.photo.tol;$('#tolOut').textContent=st.photo.tol;show('#tolBox',st.photo.cut)}
  show('#secBrush',t==='brush');
  show('#secColor',['brush','fill','text','sticker'].includes(t)||(t==='select'&&sel&&sel.t!=='im'));
  show('#secSize',t==='brush'||t==='eraser');show('#secParts',t==='fill');show('#secStk',t==='sticker');show('#secImg',t==='image');show('#secText',t==='text');
  show('#secSel',!!sel);show('#secSelNote',t==='select'&&!sel);show('#txtBox',sel&&sel.t==='tx');
  if(sel&&sel.t==='tx'){const x=$('#txt');if(document.activeElement!==x)x.value=sel.txt;$('#font').value=sel.font;$('#ol').checked=!!sel.ol}
  $$('#brs button').forEach(b=>b.classList.toggle('on',b.dataset.b===st.brush));
  $$('#sw button').forEach(b=>b.classList.toggle('on',b.dataset.c===st.color));
  $('#cc').value=/^#[0-9a-f]{6}$/i.test(st.color)?st.color:'#ff2e74';
  $('#size').value=st.size;$('#sizeOut').textContent=st.size+' px';
  if(t==='fill'){const cols=st.colors[st.prod],ov=NAMEOV[st.prod+'-'+st.types[st.prod]]||{};
    if(photo)$('#parts').innerHTML=`<button data-part="tint"><i style="background:${cols.tint}"></i>Вещь</button><button data-part="reset">Как на фото</button>`;
    else{const keys=[...new Set(d.parts.filter(p=>!p.nofill).map(p=>p.key))];$('#parts').innerHTML=keys.map(k=>`<button data-part="${k}"><i style="background:${cols[k]}"></i>${ov[k]||pr.names[k]}</button>`).join('')}}
  $('#undo').disabled=v.hist.length<2;$('#redo').disabled=!v.fut.length;
  show('#paBox',!!d.pa);$('#pa').checked=st.showPrint;
  const three=is3d();cv.hidden=three;glc.hidden=!three;$('#presets').hidden=!three;
  $$('#mode button').forEach(b=>b.classList.toggle('on',b.dataset.m===(three?'3d':'2d')));
  $$('#presets button').forEach((b,i)=>b.textContent=(st.prod==='sneaker'?['Снаружи','Носок','Внутри']:['Перед','Бок','Спина'])[i]);
  $('#hint').textContent=(t==='brush'?`Кисть «${BR[st.brush].n}»: рисуй прямо по вещи.`:HINTS[t])+(three?' Крутить: тяни за пустое место, колёсико приближает.':'');
  cv.style.cursor=t==='brush'||t==='eraser'?'crosshair':t==='text'?'text':t==='fill'?'cell':'default';
}
$('#mode').addEventListener('click',e=>{const b=e.target.closest('button');if(b)setMode(b.dataset.m)});
$('#presets').addEventListener('click',e=>{const b=e.target.closest('button');if(b&&v3)v3.view(+b.dataset.y)});
const switchView=()=>{sel=null;dirty3=true;save();syncUI();req()};
$('#prods').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;st.prod=b.dataset.p;st.side=PRODS[st.prod].sides[0][0];switchView()});
$('#sides').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;st.side=PRODS[st.prod].sides[+b.dataset.i][0];switchView()});
$('#types').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;st.types[st.prod]=b.dataset.type;switchView()});
$('#sizes').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;st.sizes[st.prod]=b.dataset.size;dirty3=true;save();syncUI();req()});
$('#tools').addEventListener('click',e=>{const b=e.target.closest('button');if(b)setTool(b.dataset.t)});
$('#brs').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;st.brush=b.dataset.b;save();syncUI()});
$('#sw').addEventListener('click',e=>{const b=e.target.closest('button');if(b)setColor(b.dataset.c,true)});
$('#cc').addEventListener('input',e=>setColor(e.target.value,false));
$('#cc').addEventListener('change',e=>setColor(e.target.value,true));
$('#size').addEventListener('input',e=>{st.size=+e.target.value;$('#sizeOut').textContent=st.size+' px';save()});
$('#parts').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const k=b.dataset.part;if(k==='reset')st.colors.photo.tint='#ffffff';else st.colors[st.prod][k]=st.color;commit();req()});
$('#stk').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const c=center();addObj({t:'st',k:b.dataset.k,c:SK[b.dataset.k].c,x:c.x,y:c.y,s:.7,r:0,f:false})});
$('#my').addEventListener('click',e=>{const rm=e.target.closest('[data-rm]');if(rm){MY=MY.filter(m=>m.id!==rm.dataset.rm);saveMy();renderMy();return}
  const b=e.target.closest('[data-my]');if(!b)return;const m=MY.find(x=>x.id===b.dataset.my);if(!m)return;const im=getImg(m.src),go=()=>placeImg(m.src,m.w||im.naturalWidth,m.h||im.naturalHeight);im.complete&&im.naturalWidth?go():im.addEventListener('load',go,{once:true})});
$('#myFile').addEventListener('change',e=>{makeSticker(e.target.files[0]);e.target.value=''});
let txtT=0;
$('#txt').addEventListener('input',e=>{if(sel&&sel.t==='tx'){sel.txt=e.target.value||' ';req();clearTimeout(txtT);txtT=setTimeout(()=>{txtT=0;commit()},700)}});
$('#txt').addEventListener('change',()=>{if(txtT){clearTimeout(txtT);txtT=0;commit()}});
$('#font').addEventListener('change',e=>{if(sel&&sel.t==='tx'){sel.font=e.target.value;commit();req()}});
$('#ol').addEventListener('change',e=>{if(sel&&sel.t==='tx'){sel.ol=e.target.checked;commit();req()}});
$('#dup').onclick=()=>{if(!sel)return;const o=JSON.parse(JSON.stringify(sel));o.x+=30;o.y+=30;addObj(o)};
$('#flip').onclick=()=>{if(sel){sel.f=!sel.f;commit();req()}};
const shift=dir=>{if(!sel)return;const os=view().objs,i=os.indexOf(sel),j=i+dir;if(j<0||j>=os.length)return;[os[i],os[j]]=[os[j],os[i]];commit();req()};
$('#up').onclick=()=>shift(1);$('#down').onclick=()=>shift(-1);$('#del').onclick=removeSel;
$('#undo').onclick=undo;$('#redo').onclick=redo;
$('#clear').onclick=()=>{const v=view();v.objs=[];sel=null;setPaint(v,null);commit();req();toast('Сторона очищена. «Отменить» вернёт всё обратно.')};
$('#pa').addEventListener('change',e=>{st.showPrint=e.target.checked;save();req()});
$('#file').addEventListener('change',e=>{readImage(e.target.files[0],im=>{const c=scaled(im,700);placeImg(c.toDataURL('image/png'),c.width,c.height)});e.target.value=''});
$('#phFile').addEventListener('change',e=>{photoFile(e.target.files[0]);e.target.value=''});
let tolT=0;
$('#tol').addEventListener('input',e=>{st.photo.tol=+e.target.value;$('#tolOut').textContent=st.photo.tol;clearTimeout(tolT);tolT=setTimeout(()=>{buildPhoto();req();save()},60)});
$('#phCut').addEventListener('change',e=>{st.photo.cut=e.target.checked;buildPhoto();syncUI();req();save()});
$('#phShade').addEventListener('change',e=>{st.photo.shade=e.target.checked;req();save()});
stage.addEventListener('dragover',e=>{e.preventDefault();$('#drop').hidden=false});
stage.addEventListener('dragleave',e=>{if(!stage.contains(e.relatedTarget))$('#drop').hidden=true});
stage.addEventListener('drop',e=>{e.preventDefault();$('#drop').hidden=true;const f=e.dataTransfer.files[0];if(st.prod==='photo'&&!st.photo.src)photoFile(f);else readImage(f,im=>{const c=scaled(im,700);placeImg(c.toDataURL('image/png'),c.width,c.height)})});
document.addEventListener('keydown',e=>{
  const typing=/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName||'');
  if(e.key==='Escape'){$$('.modal').forEach(m=>m.hidden=true);if(!typing){sel=null;syncUI();req()}return}
  if(typing)return;
  const mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
  if(mod&&k==='z'){e.preventDefault();e.shiftKey?redo():undo();return}
  if(mod&&k==='y'){e.preventDefault();redo();return}
  if((e.key==='Delete'||e.key==='Backspace')&&sel){e.preventDefault();removeSel();return}
  const map={v:'select',b:'brush',e:'eraser',g:'fill',t:'text',s:'sticker',i:'image'};
  if(!mod&&map[k])setTool(map[k]);
});
let toastT=0;function toast(m){const t=$('#toast');t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>t.hidden=true,3600)}

/* ---------- modals & export ---------- */
$$('.modal').forEach(m=>m.addEventListener('click',e=>{if(e.target===m||e.target.closest('[data-close]'))m.hidden=true}));
const itemName=()=>{const p=PRODS[st.prod];return st.prod==='photo'?p.n:`${p.n}, модель «${p.types[st.types[st.prod]]}», размер ${st.sizes[st.prod]}${st.prod==='sneaker'?' EU':''}`};
$('#real').onclick=()=>{$('#realSum').textContent=st.prod==='photo'?'Режим «Своё фото» нужен, чтобы примерить идею на своей вещи и потом сделать кастом руками. Заказать печать можно для футболок, худи и кроссовок.':`Сейчас выбрано: ${itemName()}.`;$('#mReal').hidden=false};
let expMode='pic',blob=null;
function buildExport(){
  const c=document.createElement('canvas'),d=def();blob=null;
  if(expMode==='print'&&d.pa){const a=d.pa,k=2400/Math.max(a.w,a.h);c.width=Math.round(a.w*k);c.height=Math.round(a.h*k);const g=c.getContext('2d');g.setTransform(k,0,0,k,-a.x*k,-a.y*k);g.beginPath();g.rect(a.x,a.y,a.w,a.h);g.clip();drawDesign(g,k);
    $('#expNote').textContent=`Только принт на прозрачном фоне, ${c.width}×${c.height} px, для вещи: ${itemName()}. Именно такой файл сайт потом отправит в сервис печати.`}
  else{c.width=c.height=1600;const g=c.getContext('2d');if($('#expBg').checked){g.fillStyle='#1f4f6e';g.fillRect(0,0,1600,1600);g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=2;for(let i=160;i<1600;i+=160){g.beginPath();g.moveTo(i,0);g.lineTo(i,1600);g.moveTo(0,i);g.lineTo(1600,i);g.stroke()}}if(is3d()){dirty3=true;render3d();g.drawImage(glc,0,0,1600,1600)}else renderTo(g,1600/S);
    $('#expNote').textContent=d.pa?'Картинка 1600×1600 px, чтобы показать дизайн в соцсетях.':st.prod==='photo'?'Картинка 1600×1600 px с твоей вещью и кастомом.':'Картинка 1600×1600 px. Файл для печати кроссовок делается по шаблону конкретной модели из каталога, это следующий этап.'}
  if(!DL)$('#expNote').textContent+=' Чтобы сохранить, нажми на картинку правой кнопкой или зажми её на телефоне.';
  $('#expImg').src=c.toDataURL('image/png');c.toBlob(b=>{blob=b},'image/png');
  $$('#expMode button').forEach(b=>b.classList.toggle('on',b.dataset.m===expMode));
  $('#expMode').hidden=!d.pa;$('#bgBox').hidden=expMode==='print';$('#dl').hidden=!DL;
}
$('#exp').onclick=()=>{if(st.prod==='photo'&&!PH.cut){toast('Сначала загрузи фото вещи');return}sel=null;syncUI();req();expMode='pic';buildExport();$('#mExp').hidden=false};
$('#expMode').addEventListener('click',e=>{const b=e.target.closest('button');if(b){expMode=b.dataset.m;buildExport()}});
$('#expBg').addEventListener('change',buildExport);
$('#dl').onclick=async()=>{if(!DL||!blob){toast('Картинка ещё готовится, нажми через секунду');return}
  const nm=st.prod==='photo'?'dripdraft-photo':`dripdraft-${st.prod}-${st.types[st.prod]}-${st.sizes[st.prod]}-${st.side}`;
  try{await DL.save({filename:`${nm}${expMode==='print'?'-print':''}.png`,data:blob});toast('Готово')}
  catch(e){if(e&&e.code!=='declined')toast('Не получилось сохранить. Нажми на картинку правой кнопкой или зажми её.')}};

/* ---------- boot ---------- */
function load(d){
  Object.keys(PRODS).forEach(p=>st.colors[p]={...PRODS[p].colors,...(d.colors&&d.colors[p])});
  Object.keys(st.types).forEach(p=>{const t=d.types&&d.types[p];if(t&&PRODS[p].types[t])st.types[p]=t;const s=d.sizes&&d.sizes[p];if(s&&PRODS[p].sizes.includes(s))st.sizes[p]=s});
  Object.assign(st,{prod:PRODS[d.prod]?d.prod:'tee',color:d.color||st.color,size:d.size||st.size,showPrint:d.pa!==false,brush:BR[d.brush]?d.brush:'round'});
  st.side=PRODS[st.prod].sides.some(s=>s[0]===d.side)?d.side:PRODS[st.prod].sides[0][0];
  if(d.photo)Object.assign(st.photo,d.photo);
  st.mode=d.mode==='3d'?'3d':'2d';
  Object.entries(d.views||{}).forEach(([k,x])=>{if(!VALID.has(k))return;const v=view(k);v.objs=Array.isArray(x.o)?x.o:[];setPaint(v,x.p);v.hist=[snap(v,k)]});
}
function sample(){
  const put=(k,objs,paint)=>{const v=view(k);v.objs=objs;if(paint){paint(v);v.paintURL=v.paint.toDataURL()}v.hist=[snap(v,k)]};
  let seed=7;const rnd=()=>(seed=seed*16807%2147483647)/2147483647,O=o=>({r:0,f:false,s:1,...o});
  put('tee-front',[O({t:'tx',txt:'DRIPDRAFT',font:'Unbounded',c:DARK,ol:false,x:500,y:345,s:.4}),O({t:'st',k:'flame',c:'#ff6a00',x:420,y:530,s:.72,r:-.25}),O({t:'st',k:'star',c:'#ffd400',x:592,y:500,s:.55,r:.3}),O({t:'st',k:'wow',c:'#ffd400',x:530,y:640,s:.64,r:-.12})],
    v=>{let a={x:362,y:398};for(let x=372;x<=640;x+=10){const b={x,y:398+Math.sin(x/14)*9};paintSeg(v,a,a,b,'#ff2e74',7);a=b}for(let i=0;i<14;i++)paintDot(v,{x:350+rnd()*300,y:450+rnd()*250},'#ff2e74',2+rnd()*4)});
  put('tee-back',[O({t:'tx',txt:'сделано\nвручную',font:'Caveat',c:'#ff2e74',ol:false,x:500,y:330,s:.85,r:-.08})]);
  put('hoodie-front',[O({t:'tx',txt:'чилл',font:'Pacifico',c:'#ffffff',ol:false,x:490,y:440,s:.95,r:-.1}),O({t:'st',k:'smile',c:'#ffd400',x:612,y:372,s:.42,r:.2})]);
  put('sneaker-out',[O({t:'st',k:'bolt',c:'#ffd400',x:238,y:500,s:.4,r:.2})],v=>{const cs=['#ff2e74','#141414','#ffd400'];for(let i=0;i<70;i++)paintDot(v,{x:690+rnd()*210,y:470+rnd()*120},cs[i%3],1.5+rnd()*6)});
}
function start(data){
  let d=data&&data.v===1?data:null;
  if(!d){try{d=JSON.parse(localStorage.getItem(KEY)||localStorage.getItem('kastomka-v1')||'null')}catch(e){d=null}}
  if(d&&d.v===1)load(d);else sample();
  try{MY=JSON.parse(localStorage.getItem(SKEY)||localStorage.getItem('kastomka-stickers')||'[]');if(!Array.isArray(MY))MY=[]}catch(e){MY=[]}
  if(st.photo.src)setPhoto(st.photo.src);
  if(st.mode==='3d'){init3d();if(!v3)st.mode='2d'}
  thumbs();renderMy();syncUI();fit();
  Promise.all(Object.entries(FONTS).map(([n,w])=>document.fonts.load(`${w} 80px "${n}"`,'ОГО Abc'))).then(()=>{thumbs();dirty3=true;syncUI();req()}).catch(()=>{});
}
window.claude?.hot?.snapshot?.(()=>serialize());
window.claude?.hot?.ready?window.claude.hot.ready(start):start(window.claude?.hot?.data??{});
if(window.claude?.use)window.claude.use('downloads')?.then(n=>{DL=n}).catch(()=>{});
else if(window.top===window)DL={save:({filename,data})=>{const a=document.createElement('a');a.href=URL.createObjectURL(data);a.download=filename;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500);return Promise.resolve({status:'saved'})}};
}
