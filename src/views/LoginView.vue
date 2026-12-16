<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { login } from '@/api/auth'

const router = useRouter()
const route = useRoute()

const email = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)

const logoUrl = `${import.meta.env.BASE_URL}logo.svg`

async function submit() {
  error.value = ''
  const trimmedEmail = email.value.trim()
  if (!trimmedEmail) {
    error.value = '请输入邮箱'
    return
  }
  if (!password.value) {
    error.value = '请输入密码'
    return
  }
  loading.value = true
  try {
    await login(trimmedEmail, password.value)
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/'
    await router.replace(redirect)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '登录失败'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="auth-page">
    <form class="auth-card" @submit.prevent="submit">
      <img class="auth-logo" :src="logoUrl" alt="PM Canvas" />
      <h1>PM Canvas</h1>
      <p class="auth-subtitle">无限画布原型工具</p>

      <label class="auth-field">
        <span>邮箱</span>
        <input v-model="email" type="email" autocomplete="username" placeholder="请输入邮箱" />
      </label>

      <label class="auth-field">
        <span>密码</span>
        <input v-model="password" type="password" autocomplete="current-password" placeholder="请输入密码" />
      </label>

      <p class="auth-forgot">
        <router-link :to="{ name: 'forgot-password' }">忘记密码？</router-link>
      </p>

      <p v-if="error" class="auth-error">{{ error }}</p>

      <button class="auth-submit" type="submit" :disabled="loading">
        {{ loading ? '登录中...' : '登 录' }}
      </button>

      <p class="auth-switch">
        还没有账号？
        <router-link :to="{ name: 'register', query: route.query }">立即注册</router-link>
      </p>
    </form>
  </div>
</template>
