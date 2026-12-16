export {autokey} from '../../shared/autokey.js';

export function numBetween(min: number, max: number) {
  return Math.random() * (max - min) + min;
}
