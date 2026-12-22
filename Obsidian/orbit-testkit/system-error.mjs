const ERRORS = Object.freeze({
  EPERM: [-1, "operation not permitted"],
  ENOENT: [-2, "no such file or directory"],
  EIO: [-5, "i/o error"],
  EBADF: [-9, "bad file descriptor"],
  EACCES: [-13, "permission denied"],
  EBUSY: [-16, "resource busy or locked"],
  EEXIST: [-17, "file already exists"],
  EXDEV: [-18, "cross-device link not permitted"],
  ENOTDIR: [-20, "not a directory"],
  EISDIR: [-21, "illegal operation on a directory"],
  EINVAL: [-22, "invalid argument"],
  EMFILE: [-24, "too many open files"],
  ETXTBSY: [-26, "text file is busy"],
  ENOTSUP: [-45, "operation not supported on socket"],
  ENOSPC: [-28, "no space left on device"],
  EROFS: [-30, "read-only file system"],
  ELOOP: [-62, "too many symbolic links encountered"],
  ENAMETOOLONG: [-63, "name too long"],
  ENOTEMPTY: [-66, "directory not empty"],
});

export const SYSTEM_ERROR_CODES = Object.freeze(Object.keys(ERRORS));

export function systemError(code, syscall, path, dest) {
  const known = ERRORS[code];
  if (!known) throw new Error(`Unknown system error ${code}; known: ${SYSTEM_ERROR_CODES.join(", ")}`);
  const [errno, text] = known;
  const where = path === undefined ? "" : dest === undefined ? ` '${path}'` : ` '${path}' -> '${dest}'`;
  const error = new Error(`${code}: ${text}, ${syscall}${where}`);
  return Object.assign(error, { errno, code, syscall }, path === undefined ? {} : { path }, dest === undefined ? {} : { dest });
}
