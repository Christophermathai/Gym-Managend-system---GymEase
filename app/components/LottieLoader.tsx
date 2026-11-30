'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { motion } from 'framer-motion';

const Lottie = dynamic(() => import('lottie-react'), { ssr: false });

let cachedAnimationData: object | null = null;
let animationPromise: Promise<object | null> | null = null;

function loadAnimationData(): Promise<object | null> {
    if (cachedAnimationData) return Promise.resolve(cachedAnimationData);
    if (!animationPromise) {
        animationPromise = fetch('/Woman%20Strength%20Training%20with%20Dumbbells.json')
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (data) cachedAnimationData = data;
                return data;
            })
            .catch(() => null);
    }
    return animationPromise;
}

interface LottieLoaderProps {
    size?: number;
    className?: string;
}

const LottieLoader = ({ size = 96, className = "" }: LottieLoaderProps) => {
    const [animationData, setAnimationData] = useState<object | null>(cachedAnimationData);

    useEffect(() => {
        if (animationData) return;
        let mounted = true;
        loadAnimationData().then((data) => {
            if (mounted && data) {
                setAnimationData(data);
            }
        });
        return () => {
            mounted = false;
        };
    }, [animationData]);

    return (
        <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.05 }}
            transition={{ duration: 0.3, ease: "easeInOut" }}
            className={`relative flex items-center justify-center shrink-0 overflow-hidden rounded-2xl ${className}`}
            style={{ width: size, height: size, maxWidth: size, maxHeight: size }}
        >
            <div
                className="w-full h-full flex items-center justify-center [&>div]:w-full [&>div]:h-full [&_svg]:!w-full [&_svg]:!h-full [&_svg]:max-w-full [&_svg]:max-h-full"
                style={{ width: size, height: size }}
            >
                {animationData ? (
                    <Lottie
                        animationData={animationData}
                        loop={true}
                        style={{ width: '100%', height: '100%' }}
                    />
                ) : (
                    <div
                        className="rounded-full border-2 border-obsidian-600 border-t-electric-500 animate-spin"
                        style={{ width: Math.max(24, Math.round(size * 0.4)), height: Math.max(24, Math.round(size * 0.4)) }}
                        aria-label="Loading"
                    />
                )}
            </div>
        </motion.div>
    );
};

export default LottieLoader;
