declare module 'ssf' {
  const SSF: { format(fmt: string | number, v: unknown, o?: object): string };
  export default SSF;
}
