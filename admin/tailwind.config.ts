import type { Config } from 'tailwindcss';

const config: Config = {
    content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
    theme: {
        extend: {
            fontFamily: {
                sans: ['Inter', 'system-ui', 'sans-serif'],
            },
            colors: {
                surface: {
                    DEFAULT: '#141414',  // sidebar
                    card: '#1a1a1a',     // cards, panels
                    input: '#262626',    // inputs
                    hover: '#222222',    // hover states
                },
            },
        },
    },
    plugins: [],
};

export default config;
