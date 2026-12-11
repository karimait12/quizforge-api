import './globals.css';

export const metadata = { title: 'QuizForge Admin' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `window.tailwind = window.tailwind || {}; window.tailwind.config = {
              darkMode: 'class',
              theme: {
                extend: {
                  colors: {
                    background: 'hsl(var(--background))',
                    foreground: 'hsl(var(--foreground))',
                    card: 'hsl(var(--card))',
                    'card-foreground': 'hsl(var(--card-foreground))',
                    primary: 'hsl(var(--primary))',
                    'primary-foreground': 'hsl(var(--primary-foreground))',
                    muted: 'hsl(var(--muted))',
                    'muted-foreground': 'hsl(var(--muted-foreground))',
                    border: 'hsl(var(--border))',
                    accent: 'hsl(var(--accent))',
                    'accent-foreground': 'hsl(var(--accent-foreground))',
                    destructive: 'hsl(var(--destructive))',
                    'destructive-foreground': 'hsl(var(--destructive-foreground))',
                  },
                  borderRadius: { lg: '0.75rem', md: '0.5rem', sm: '0.375rem' },
                },
              },
            };`,
          }}
        />
        <script src="https://cdn.tailwindcss.com" async></script>
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">{children}</body>
    </html>
  );
}
