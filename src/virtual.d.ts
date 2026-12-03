/** The short git commit (`a1b2c3d`, `a1b2c3d+dirty` or `unknown`), from tools/gitVersion.ts. */
declare module 'virtual:git-version' {
  const version: string;
  export default version;
}
