# WebGPUDriver

## 编译配置

​	目前在引擎库的编译配置中已经去掉了WebGPU编译的相关配置，为了编译引擎的WebGPU内容，需要按照下面的操作，重新配置引擎编译配置中对WebGPU的配置处理：

- 在引擎库目录下打开 config.mjs 配置文件
- 将config.mjs文件的  :139行 ~ :158行，对WebGPU的编译配置注释打开
- 在引擎项目根目录下，重新执行npm run build 命令，执行完毕后，编译好的引擎库文件及WebGPU相关引擎库文件都在引擎根目录/build文件夹下  