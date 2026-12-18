<script setup lang="ts">
import { product } from "./catalog";

const price = product.price.toFixed(2);
</script>

<template>
  <article class="product">
    <h2>{{ product.title }}</h2>
    <p>{{ product.description }}</p>
    <span>{{ product.currency }} {{ price }}</span>
    <small>{{ product.stock }} available</small>
  </article>
</template>
