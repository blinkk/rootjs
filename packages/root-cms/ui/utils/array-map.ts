import {generateArrayKey} from '../../shared/marshal.js';

export interface ArrayMap {
  [key: string]: any;
  _array: string[];
}

/**
 * Converts an array of objects to a map, where the keys are random and the
 * array order is preserved through the `_array` field.
 */
export function toArrayMap(arr: any[]): ArrayMap {
  const arrayMap: ArrayMap = {_array: []};
  const used = new Set<string>();
  arr.forEach((item) => {
    let key = arrayKey();
    while (used.has(key)) {
      key = arrayKey();
    }
    used.add(key);
    arrayMap._array.push(key);
    arrayMap[key] = item;
  });
  return arrayMap;
}

export function arrayKey() {
  return generateArrayKey();
}
