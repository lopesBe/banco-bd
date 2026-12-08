(function () {
    const LOTTIE_CACHE = new Map();
    const LOTTIE_INSTANCES = new WeakMap();

    function prefersReducedMotion() {
        return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    async function loadLottieData(name) {
        if (LOTTIE_CACHE.has(name)) {
            return LOTTIE_CACHE.get(name);
        }
        const promise = fetch(`assets/lottie/${name}.json`)
            .then((res) => (res.ok ? res.json() : null))
            .catch(() => null);
        LOTTIE_CACHE.set(name, promise);
        return promise;
    }

    async function playLottie(container, name, options = {}) {
        if (!container || typeof window.lottie === 'undefined') {
            return null;
        }
        const { loop = false, autoplay = true, onComplete } = options;

        const existing = LOTTIE_INSTANCES.get(container);
        if (existing) {
            existing.destroy();
            LOTTIE_INSTANCES.delete(container);
        }
        container.innerHTML = '';

        const animationData = await loadLottieData(name);
        if (!animationData) {
            return null;
        }

        const reduced = prefersReducedMotion();
        const anim = window.lottie.loadAnimation({
            container,
            renderer: 'svg',
            loop: reduced ? false : loop,
            autoplay: reduced ? false : autoplay,
            animationData,
        });

        LOTTIE_INSTANCES.set(container, anim);

        if (reduced) {
            anim.goToAndStop(Math.max(0, anim.totalFrames - 1), true);
            if (typeof onComplete === 'function') {
                setTimeout(onComplete, 80);
            }
            return anim;
        }

        if (typeof onComplete === 'function' && !loop) {
            anim.addEventListener('complete', onComplete);
        }

        return anim;
    }

    function destroyLottie(container) {
        if (!container) return;
        const existing = LOTTIE_INSTANCES.get(container);
        if (existing) {
            existing.destroy();
            LOTTIE_INSTANCES.delete(container);
        }
        container.innerHTML = '';
    }

    function animateCounter(el) {
        if (!el || typeof window.gsap === 'undefined' || prefersReducedMotion()) return;
        window.gsap.fromTo(
            el,
            { scale: 1 },
            { scale: 1.24, duration: 0.16, ease: 'power2.out', yoyo: true, repeat: 1, clearProps: 'transform' }
        );
    }

    function shakeField(el) {
        if (!el || typeof window.gsap === 'undefined' || prefersReducedMotion()) return;
        window.gsap.fromTo(
            el,
            { x: 0 },
            {
                keyframes: [
                    { x: -8, duration: 0.06 },
                    { x: 8, duration: 0.06 },
                    { x: -6, duration: 0.06 },
                    { x: 5, duration: 0.06 },
                    { x: 0, duration: 0.06 },
                ],
                ease: 'power2.inOut',
                clearProps: 'transform',
            }
        );
    }

    function animateModalIn(panelEl) {
        if (!panelEl || typeof window.gsap === 'undefined' || prefersReducedMotion()) return;
        window.gsap.fromTo(
            panelEl,
            { opacity: 0, y: 16, scale: 0.98 },
            { opacity: 1, y: 0, scale: 1, duration: 0.26, ease: 'power2.out', clearProps: 'transform,opacity' }
        );
    }

    function animatePanelSwitch(panelEl) {
        if (!panelEl || typeof window.gsap === 'undefined' || prefersReducedMotion()) return;
        window.gsap.fromTo(
            panelEl,
            { opacity: 0, y: 10 },
            { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out', clearProps: 'transform,opacity' }
        );
    }

    function initStoreAnimations() {
        if (typeof window.gsap === 'undefined') return;
        const gsap = window.gsap;
        if (typeof window.ScrollTrigger !== 'undefined') {
            gsap.registerPlugin(window.ScrollTrigger);
        }

        const mm = gsap.matchMedia();
        mm.add('(prefers-reduced-motion: no-preference)', () => {
            const heroItems = document.querySelectorAll('.hero-animate');
            if (heroItems.length) {
                gsap.from(heroItems, {
                    opacity: 0,
                    y: 18,
                    duration: 0.48,
                    stagger: 0.07,
                    ease: 'power2.out',
                    clearProps: 'transform,opacity',
                });
            }

            if (typeof window.ScrollTrigger !== 'undefined') {
                document.querySelectorAll('.reveal-section').forEach((section) => {
                    gsap.from(section, {
                        opacity: 0,
                        y: 22,
                        duration: 0.45,
                        ease: 'power2.out',
                        clearProps: 'transform,opacity',
                        scrollTrigger: {
                            trigger: section,
                            start: 'top 88%',
                            once: true,
                        },
                    });
                });
            }
        });
    }

    function animateProductCards(container) {
        if (!container || typeof window.gsap === 'undefined' || prefersReducedMotion()) return;
        const cards = Array.from(container.querySelectorAll('.produto-card')).slice(0, 12);
        if (!cards.length) return;
        window.gsap.fromTo(
            cards,
            { opacity: 0, y: 14 },
            {
                opacity: 1,
                y: 0,
                duration: 0.34,
                stagger: 0.035,
                ease: 'power2.out',
                clearProps: 'transform,opacity',
                overwrite: 'auto',
            }
        );
    }

    function initLoginAnimations() {
        if (typeof window.gsap === 'undefined') return;
        const mm = window.gsap.matchMedia();
        mm.add('(prefers-reduced-motion: no-preference)', () => {
            window.gsap.from('.login-brand-animate', {
                opacity: 0,
                y: 16,
                duration: 0.45,
                stagger: 0.08,
                ease: 'power2.out',
                clearProps: 'transform,opacity',
            });
            window.gsap.from('.login-form-card', {
                opacity: 0,
                y: 18,
                duration: 0.45,
                delay: 0.08,
                ease: 'power2.out',
                clearProps: 'transform,opacity',
            });
        });
    }

    window.LojaMotion = {
        prefersReducedMotion,
        playLottie,
        destroyLottie,
        animateCounter,
        shakeField,
        animateModalIn,
        animatePanelSwitch,
        initStoreAnimations,
        animateProductCards,
        initLoginAnimations,
    };
})();

