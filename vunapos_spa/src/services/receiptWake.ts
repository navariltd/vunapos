// A broadcast can wake an existing local print job, never create one.
const listeners = new Map<string, () => void>();
const key = (profile: string, type: string, name: string) => JSON.stringify([profile, type, name]);

export function wakeReceiptCheck(profile: string, type: string, name: string) {
	listeners.get(key(profile, type, name))?.();
}

export function receiptWake(profile: string, type: string, name: string) {
	const id = key(profile, type, name);
	let signalled = false;
	let resume: (() => void) | undefined;
	listeners.set(id, () => { signalled = true; resume?.(); });
	return {
		wait: async () => {
			if (!signalled) await new Promise<void>(resolve => {
				const timer = setTimeout(resolve, 4000);
				resume = () => { clearTimeout(timer); resolve(); };
			});
			resume = undefined;
			signalled = false;
		},
		close: () => listeners.delete(id),
	};
}
