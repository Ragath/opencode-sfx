export declare const SfxRpc: {
    readonly id: "opencode-sfx";
    readonly methods: {
        readonly newSession: {
            input: {
                type: string;
                properties: {};
                additionalProperties: boolean;
            };
            output: {
                type: string;
                properties: {};
                additionalProperties: boolean;
            };
        };
        readonly sessionSwitched: {
            input: {
                type: string;
                properties: {};
                additionalProperties: boolean;
            };
            output: {
                type: string;
                properties: {};
                additionalProperties: boolean;
            };
        };
    };
    readonly events: {};
};
