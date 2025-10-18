import { useEffect, useState } from 'react';
import { WebContainer } from '@webcontainer/api';

declare global {
    interface Window {
        __webcontainer_instance__?: WebContainer;
    }
}

export function useWebContainer() {
    const [webcontainer, setWebcontainer] = useState<WebContainer | undefined>(window.__webcontainer_instance__);

    useEffect(() => {
        if (window.__webcontainer_instance__) {
            setWebcontainer(window.__webcontainer_instance__);
            return;
        }

        let mounted = true;

        async function main() {
            const webcontainerInstance = await WebContainer.boot();
            if (!mounted) return;
            window.__webcontainer_instance__ = webcontainerInstance;
            setWebcontainer(webcontainerInstance);
        }

        main();

        return () => {
            mounted = false;
        };
    }, []);

    return webcontainer;
}