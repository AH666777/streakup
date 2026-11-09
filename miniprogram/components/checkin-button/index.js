/**
 * checkin-button
 *
 * 项目书 §7.1 要求：打卡操作做防抖，防止狂点造成重复记录。
 * 这里用「pressed 锁 + 提交锁」双保险：按下 60ms 内的重复点击直接忽略，
 * 并且等待父组件 Promise 期间禁止再次触发。
 */
Component({
  options: {
    addGlobalClass: true
  },

  properties: {
    // done: 今日是否已达标
    done: { type: Boolean, value: false },
    // count / targetCount：多次数习惯展示 "2/8"
    count: { type: Number, value: 0 },
    targetCount: { type: Number, value: 1 },
    // disabled：今日非打卡日
    disabled: { type: Boolean, value: false },
    // loading：父组件请求进行中，期间不可再次触发
    loading: { type: Boolean, value: false }
  },

  data: {
    pressed: false,
    animating: false,
    status: 'idle',
    label: '打卡'
  },

  observers: {
    'loading, done, count, targetCount, disabled': function (loading, done, count, targetCount, disabled) {
      let label;
      if (loading) label = '处理中';
      else if (disabled) label = '今日无需';
      else if (done) label = '已完成';
      else if (targetCount > 1) label = `${count}/${targetCount}`;
      else label = '打卡';

      this.setData({
        label,
        status: loading ? 'loading' : (disabled ? 'idle' : (done ? 'done' : 'idle'))
      });
    }
  },

  lifetimes: {
    attached() {
      this.locked = false;
      this.pressedAt = 0;
    },
    detached() {
      clearTimeout(this.timer);
      clearTimeout(this.animTimer);
    }
  },

  methods: {
    onTouchStart() {
      if (this.locked || this.data.disabled || this.data.loading) return;
      // 防抖：60ms 内的重复按下忽略
      const now = Date.now();
      if (now - this.pressedAt < 60) return;
      this.pressedAt = now;
      // 涟漪节点用 wx:if 控制，必须先卸掉再挂上，动画才会重新播放。
      // 原来 animating 置 true 后从不复位，结果只有首次点击有反馈。
      // 两个 setData 要串行：同一帧内 false→true 会被合并，节点不会重建。
      this.setData({ pressed: true, animating: false }, () => {
        this.setData({ animating: true });
      });
      clearTimeout(this.animTimer);
      this.animTimer = setTimeout(() => this.setData({ animating: false }), 600);
    },

    onTouchEnd() {
      if (!this.data.pressed) return;
      this.setData({ pressed: false });
      if (this.locked || this.data.disabled || this.data.loading) return;
      this.trigger();
    },

    onTouchCancel() {
      this.setData({ pressed: false });
    },

    trigger() {
      if (this.locked) return;
      this.locked = true;
      this.triggerEvent('checkin');
      // 兜底：1.2s 后自动解锁，避免异常情况下按钮永久卡住
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.locked = false; }, 1200);
    },

    /** 由父组件在请求结束后调用，立刻解锁 */
    unlock() {
      clearTimeout(this.timer);
      this.locked = false;
    }
  }
});