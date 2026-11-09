<script>
import api from './utils/api';
import config from './config/index';

export default {
  onLaunch() {
    // Mock 模式不初始化 uniCloud，避免无后端时报错
    if (!config.USE_MOCK) {
      if (typeof uniCloud !== 'undefined') {
        // provider 必须与项目目录名一致：uniCloud-aliyun → 'aliyun'
        // 若换用腾讯云空间，目录名是 uniCloud-tcb，需改成 'tcb'
        uniCloud.init({ provider: 'aliyun' });
        console.log('[StreakUp] 已初始化 uniCloud（aliyun），数据走云端');
      } else {
        console.warn('[StreakUp] 未检测到 uniCloud，请确认已在 HBuilderX 中关联云服务空间');
      }
    } else {
      console.log('[StreakUp] 当前为 Mock 模式，数据保存在本地 Storage。关闭方式见 config/index.js 的 USE_MOCK');
    }

    // 首次进入的隐私授权弹窗（项目书 §0.2，审核必需）
    if (!uni.getStorageSync('streakup:privacyAccepted')) {
      setTimeout(() => this.showPrivacyDialog(), 800);
    }

    this.loadVip();
  },

  methods: {
    showPrivacyDialog() {
      uni.showModal({
        title: '隐私保护指引',
        content: '本小程序仅收集用于保存打卡数据的账号标识，不收集手机号、位置等信息。你可以随时在「我的 - 关于」中清除全部数据。',
        confirmText: '同意并继续',
        cancelText: '暂不使用',
        success: (res) => {
          if (res.confirm) {
            uni.setStorageSync('streakup:privacyAccepted', true);
          } else {
            uni.showToast({ title: '需同意后才能使用', icon: 'none' });
          }
        }
      });
    },

    async loadVip() {
      try {
        return await api.vip();
      } catch (e) {
        return { isVip: false, habitCount: 0, freeLimit: 3 };
      }
    }
  }
};
</script>

<style lang="scss">
@import '@/uni.scss';
</style>