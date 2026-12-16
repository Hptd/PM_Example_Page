<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { register, requestRegisterOtp } from '@/api/auth'

const router = useRouter()
const route = useRoute()

const email = ref('')
const code = ref('')
const password = ref('')
const confirmPassword = ref('')
const error = ref('')
const notice = ref('')
const loading = ref(false)
const sending = ref(false)
const cooldown = ref(0)
let timer: ReturnType<typeof setInterval> | null = null

const logoUrl = `${import.meta.env.BASE_URL}logo.svg`

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function startCooldown() {
  cooldown.value = 60
  if (timer) clearInterval(timer)
  timer = setInterval(() => {
    cooldown.value -= 1
    if (cooldown.value <= 0 && timer) {
      clearInterval(timer)
      timer = null
      cooldown.value = 0
    }
  }, 1000)
}

onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})

async function sendCode() {
  error.value = ''
  notice.value = ''
  const trimmedEmail = email.value.trim()
  if (!isEmail(trimmedEmail)) {
    error.value = '请输入正确的邮箱地址'
    return
  }
  sending.value = true
  try {
    await requestRegisterOtp(trimmedEmail)
    notice.value = '验证码已发送，请查收邮箱（本地开发请查看后端日志）'
    startCooldown()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '发送验证码失败'
  } finally {
    sending.value = false
  }
}

async function submit() {
  error.value = ''
  notice.value = ''
  const trimmedEmail = email.value.trim()
  if (!isEmail(trimmedEmail)) {
    error.value = '请输入正确的邮箱地址'
    return
  }
  if (!/^\d{6}$/.test(code.value.trim())) {
    error.value = '请输入 6 位数字验证码'
    return
  }
  if (password.value.length < 8 || password.value.length > 128) {
    error.value = '密码长度必须在 8 到 128 个字符之间'
    return
  }
  if (password.value !== confirmPassword.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  loading.value = true
  try {
    await register(trimmedEmail, password.value, code.value.trim())
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/'
    await router.replace(redirect)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '注册失败'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="auth-page">
    <form class="auth-card" @submit.prevent="submit">
      <img class="auth-logo" :src="logoUrl" alt="PM Canvas" />
      <h1>注册账号</h1>
      <p class="auth-subtitle">使用邮箱验证码注册 PM Canvas</p>

      <label class="auth-field">
        <span>邮箱</span>
        <input v-model="email" type="email" autocomplete="username" placeholder="请输入邮箱" />
      </label>

      <label class="auth-field">
        <span>验证码</span>
        <div class="auth-code-row">
          <input v-model="code" type="text" inputmode="numeric" maxlength="6" placeholder="6 位数字验证码" />
          <button
            class="auth-code-btn"
            type="button"
            :disabled="sending || cooldown > 0"
            @click="sendCode"
          >
            {{ cooldown > 0 ? `${cooldown}s` : sending ? '发送中...' : '发送验证码' }}
          </button>
        </div>
      </label>

      <label class="auth-field">
        <span>密码</span>
        <input v-model="password" type="password" autocomplete="new-password" placeholder="8~128 个字符" />
      </label>

      <label class="auth-field">
        <span>确认密码</span>
        <input v-model="confirmPassword" type="password" autocomplete="new-password" placeholder="请再次输入密码" />
      </label>

      <p v-if="notice" class="auth-notice">{{ notice }}</p>
      <p v-if="error" class="auth-error">{{ error }}</p>

      <button class="auth-submit" type="submit" :disabled="loading">
        {{ loading ? '注册中...' : '注 册' }}
      </button>

      <p class="auth-switch">
        已有账号？
        <router-link :to="{ name: 'login', query: route.query }">返回登录</router-link>
      </p>
    </form>
  </div>
</template>
