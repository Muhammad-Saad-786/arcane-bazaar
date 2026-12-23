export function returnTo(from) {
  if (typeof from !== "string" || !/^\/(?![/\\])/.test(from) || /[\r\n\t]/.test(from))
    return "/";
  return from;
}
