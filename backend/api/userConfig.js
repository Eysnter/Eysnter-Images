import { fetchPageConfig } from "../utils/sysConfig";

export async function onRequest(context) {
    const { env } = context;
    const PageConfig = await fetchPageConfig(env);
    const userConfigList = PageConfig.config;
    const userConfig = {};
    
    for (const config of userConfigList) {
        if (config.value !== undefined && config.value !== null && config.value !== '') {
            // 将config解析为JSON对象，若解析失败则返回原始字符串
            try {
                userConfig[config.id] = JSON.parse(config.value);
            } catch (error) {
                userConfig[config.id] = config.value;
            }
        } else if (config.type === 'boolean' && config.default !== undefined) {
            // 布尔类型使用默认值
            userConfig[config.id] = config.default;
        }
    }

    return new Response(JSON.stringify(userConfig), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
}
