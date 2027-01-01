import path from 'path';

/** Whether a path is a folder or something in it. */
export const isWithin = (dir: string, file: string): boolean => {
  const relative = path.relative(path.resolve(dir), path.resolve(file));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};
