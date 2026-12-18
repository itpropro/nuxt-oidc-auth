<script setup lang="ts">
import shield from '~/assets/nuxt-oidc-auth-dark.png?inline'

defineOptions({ inheritAttrs: false })

defineProps<{
  title: string
  description?: string
}>()
</script>

<template>
  <div
    class="card relative flex h-full w-full flex-col justify-between overflow-hidden px-[72px] py-[60px] text-white"
  >
    <div class="absolute top-0 right-[-68px] flex size-[600px] items-center justify-center">
      <div class="orbit absolute size-[580px] rounded-full opacity-40" />
      <div class="orbit absolute size-[450px] rounded-full opacity-65" />
      <div class="orbit absolute size-[320px] rounded-full" />
      <img :src="shield" alt="" class="size-[208px]" />
    </div>

    <div class="text-[34px] font-bold tracking-tight text-[#60edbc]">Nuxt OIDC Auth</div>
    <div class="flex w-[730px] flex-col gap-[22px]">
      <h1 class="m-0 text-[82px] leading-none font-bold tracking-tight">{{ title }}</h1>
      <p v-if="description" class="m-0 text-[34px] leading-tight text-[#c2d4e4]">
        {{ description }}
      </p>
    </div>
    <div class="text-[26px] text-[#99b9c9]">nuxtoidc.cloud</div>
  </div>
</template>

<style scoped>
.card {
  background: linear-gradient(110deg, #071122 30%, #092939 74%, #09554f);
}

.orbit {
  border: 2px solid rgb(75 235 185 / 20%);
}
</style>
