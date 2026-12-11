declare module '*.css';
declare module 'next/*';
declare module 'next/server' {
  export type NextRequest = any;
  export type NextResponse = any;
  export const NextResponse: any;
}
declare module 'next/navigation' {
  export function useRouter(): any;
  export function usePathname(): string;
  export function redirect(path: string): never;
  export function notFound(): never;
}
declare module 'next' {
  export type NextConfig = any;
}
declare module 'next/link' {
  const Link: any;
  export default Link;
}
declare module 'next/headers' {
  export function cookies(): any;
}
declare module 'next/cache' {
  export function revalidatePath(path: string): void;
}
declare module 'recharts';
declare module 'lucide-react';