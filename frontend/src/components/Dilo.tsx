import { useEffect, useState } from 'react';
import './dilo.css';

const ink = '#191917';
const ivory = '#fff7e9';

function Head() {
  return <g className="dilo-head">
    <path fill={ivory} d="M10 39C9 24 21 15 35 16c15 0 25 10 25 24S48 62 34 61C20 61 10 54 10 39Z"/>
    <path fill="none" d="M35 16c11-3 8-14-1-12-8 1-6 8 0 5"/>
    <g className="dilo-eyes" fill={ink} stroke="none">
      <ellipse cx="34" cy="39" rx="2" ry="2.7"/><ellipse cx="45" cy="38" rx="2" ry="2.7"/>
    </g>
  </g>;
}

let brandShown = false;
export function HeaderBrand() {
  const [intro] = useState(() => !brandShown);
  useEffect(() => { brandShown = true; }, []);
  return <span aria-hidden="true" className={'dilo-brand ' + (intro ? 'dilo-intro' : '')}>
    <svg viewBox="45 45 1212 1124" preserveAspectRatio="xMidYMid meet"
      fill="#151411" focusable="false">
      <g className="pocket-peek">
        {/* The tuft is part of the same continuous contour as the forehead. */}
        <path d="M655 271 C611 262 564 255 525 258
          C534 238 543 220 536 199 C529 176 503 165 476 170
          C422 177 371 232 355 295 C184 349 65 494 65 647
          C65 792 152 904 278 956 C411 1011 554 991 658 923 Z"/>
        <path fill="#fdf8f0" d="M658 322 C610 304 549 297 501 304
          C485 307 474 295 476 280 C478 260 489 239 496 224
          C501 211 486 207 470 214 C430 227 401 269 393 310
          C391 323 383 330 370 334 C219 380 109 511 109 647
          C109 779 194 875 304 918 C422 963 548 947 653 878 Z"/>
        <path className="pocket-eye" d="M333 565 C308 577 312 612 328 642
          C344 672 367 688 388 676 C410 664 407 634 392 602
          C377 572 354 552 333 565 Z"/>
        <path className="pocket-eye" d="M500 493 C477 504 477 537 489 567
          C502 599 525 618 548 607 C573 596 574 564 558 530
          C545 501 522 482 500 493 Z"/>
      </g>
      <path d="M642 128 L712 128 C1001 128 1237 343 1237 638
        C1237 929 1004 1146 715 1146 L638 1146 Q617 1146 617 1124
        L617 153 Q617 128 642 128 Z"/>
      <path d="M647 739 C562 739 500 808 500 925
        C500 1036 554 1103 637 1103 C704 1103 756 1053 756 923
        C756 803 713 739 647 739 Z"/>
      <path fill="#fdf8f0" d="M646 782 C583 782 543 836 543 925
        C543 1005 577 1060 642 1060 C679 1060 703 1046 703 1021
        C703 1002 689 989 669 989 L628 989 C605 989 605 956 628 956
        L674 956 C696 956 710 940 710 921 C710 901 693 885 673 885
        L628 885 C605 885 605 852 628 852 L670 852
        C691 852 703 836 703 818 C703 795 681 782 646 782 Z"/>
      <g className="pocket-accents">
        <path d="M194 135 C203 122 219 119 233 128 L279 163
          C294 174 295 189 285 202 C277 214 260 215 247 207
          L201 176 C186 167 184 149 194 135 Z"/>
        <path d="M310 69 C328 65 343 76 347 95 L355 145
          C358 161 348 174 332 177 C316 180 303 170 300 154
          L289 110 C284 89 294 73 310 69 Z"/>
      </g>
    </svg><span className="dilo-link">Link</span>
  </span>;
}

export function ActivityDilo({ reader }: { reader: boolean }) {
  return <svg className={reader ? 'dilo-reader' : 'dilo-alarm'} aria-hidden="true" viewBox={reader ? '0 0 88 83' : '0 0 112 83'} fill={ivory} stroke={ink} strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round">
    <ellipse cx={reader ? 44 : 54} cy="76" rx={reader ? 39 : 50} ry="3" fill="#e8ded2" stroke="none"/>
    <g transform={reader ? 'translate(7 2)' : 'translate(0 3)'}>
      <Head/>
      {!reader && <><path fill="none" d="m23 60-5 9 4 2m16-10-1 10h4"/><path className="dilo-lids" fill="none" d="M30 38q4 6 8 0m3-1q4 6 8-1"/></>}
    </g>
    {reader ? <>
      <path d="M8 50q18-6 35 6 16-13 36-8l6 26q-22-5-42 4-17-9-39-4Zm35 6v22"/>
      <path fill="none" d="M13 57q13-2 23 3m-23 5q12-2 23 3m15-8q11-6 22-5m-21 13q10-5 22-5"/>
      <path className="dilo-page" d="M44 74V57q13-11 30-13l-4 21q-13 0-26 9Z"/>
      <ellipse cx="8" cy="60" rx="3.4" ry="5"/><ellipse cx="79" cy="59" rx="3.4" ry="5"/>
    </> : <>
      <g className="dilo-clock"><path d="m67 67-5 7m26-7 5 7M60 42q-1-13 12-10Zm25-10q12-4 13 10Z"/>
        <circle cx="78" cy="54" r="18"/><path fill="none" d="M78 41v2m13 11h-2m-11 13v-2m-13-11h2m11-8v9l-6 4"/>
      </g>
      <path d="M42 52q6 4 12 0c7-4 11 4 4 7q-9 4-17-1" />
      <path className="dilo-ring" fill="none" d="m91 23 3-5m4 10 5-2m-18-4-1-5"/>
    </>}
  </svg>;
}
