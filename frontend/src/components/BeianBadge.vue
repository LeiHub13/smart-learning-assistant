<template>
  <a
    class="beian-badge"
    href="https://beian.mps.gov.cn/#/query/webSearch?code=32011502014622"
    target="_blank"
    rel="noopener"
  >
    <img :src="badge" alt="公安联网备案图标" />
    <span>苏公网安备32011502014622号</span>
  </a>
</template>

<script setup>
import badge from '../assets/beian-ghs.png'
</script>

<style scoped>
.beian-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
  color: inherit;
  text-decoration: none;
}
.beian-badge img {
  width: 14px;
  height: 14px;
  display: block;
}
.beian-badge:hover {
  text-decoration: underline;
}
</style>
