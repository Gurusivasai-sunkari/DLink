import peep01 from './peep-01.svg?raw';
import peep02 from './peep-02.svg?raw';
import peep03 from './peep-03.svg?raw';
import peep04 from './peep-04.svg?raw';
import peep05 from './peep-05.svg?raw';
import peep06 from './peep-06.svg?raw';
import peep07 from './peep-07.svg?raw';
import peep08 from './peep-08.svg?raw';
import peep09 from './peep-09.svg?raw';
import peep10 from './peep-10.svg?raw';
import peep11 from './peep-11.svg?raw';
import peep12 from './peep-12.svg?raw';
import peep13 from './peep-13.svg?raw';
import peep14 from './peep-14.svg?raw';
import peep15 from './peep-15.svg?raw';
import peep16 from './peep-16.svg?raw';
import peep17 from './peep-17.svg?raw';
import peep18 from './peep-18.svg?raw';
import peep19 from './peep-19.svg?raw';
import peep20 from './peep-20.svg?raw';

const stripSafeComments = (svg: string): string =>
  svg.replace(/<!--[\s\S]*?-->/g, '').trim();

export const RAW_PEEPS: string[] = [
  peep01, peep02, peep03, peep04, peep05,
  peep06, peep07, peep08, peep09, peep10,
  peep11, peep12, peep13, peep14, peep15,
  peep16, peep17, peep18, peep19, peep20,
].map(stripSafeComments);
