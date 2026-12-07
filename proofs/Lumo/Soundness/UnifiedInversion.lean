import Lumo.Soundness.UnifiedSignature

set_option linter.unusedSimpArgs false

/-! Inversion of computation typing: every derivation is a syntax-directed head
followed by subtyping and effect widening. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem Included.append_left' {α : Type} {xs ys : List α} (h : Included xs ys) (front : List α) :
    Included (front ++ xs) (front ++ ys) := by
  intro x hx
  rcases List.mem_append.mp hx with hx | hx
  · exact List.mem_append_left _ hx
  · exact List.mem_append_right _ (h x hx)

theorem SubVs.refl' : ∀ ts : List VTy, SubVs ts ts
  | [] => .nil
  | _ :: ts => .cons .refl (SubVs.refl' ts)

theorem SubVs.trans' {a b c : List VTy} (h : SubVs a b) (h' : SubVs b c) : SubVs a c := by
  induction a generalizing b c with
  | nil => cases h; exact h'
  | cons x xs ih =>
    cases h with
    | cons hx hs => cases h' with | cons hy hs' => exact .cons (.trans hx hy) (ih hs hs')

theorem SubCs.trans' {a b c : List CTy} (h : SubCs a b) (h' : SubCs b c) : SubCs a c := by
  induction a generalizing b c with
  | nil => cases h; exact h'
  | cons x xs ih =>
    cases h with
    | cons hx hs => cases h' with | cons hy hs' => exact .cons (.trans hx hy) (ih hs hs')

theorem SubFields.trans' {a b c : List (String × CTy)} (h : SubFields a b) (h' : SubFields b c) :
    SubFields a c := by
  induction a generalizing b c with
  | nil => cases h; exact h'
  | cons x xs ih =>
    cases h with
    | cons hx hs => cases h' with | cons hy hs' => exact .cons (.trans hx hy) (ih hs hs')

theorem SubFields.refl' : ∀ fs : List (String × CTy), SubFields fs fs
  | [] => .nil
  | (_, _) :: fs => .cons .refl (SubFields.refl' fs)

theorem SubCs.refl' : ∀ rs : List CTy, SubCs rs rs
  | [] => .nil
  | _ :: rs => .cons .refl (SubCs.refl' rs)

/- The shape of the larger side of a computation subtype. -/
def SubCShape : CTy → CTy → Prop
  | .ret a, b => ∃ y, b = .ret y ∧ SubV a y
  | .fn es vs cs r, b => ∃ es' vs' cs' r', b = .fn es' vs' cs' r' ∧ Included es es' ∧
      SubVs vs' vs ∧ SubCs cs' cs ∧ SubC r r'
  | .bundle fs, b => ∃ gs, b = .bundle gs ∧ SubFields fs gs
  | .handler r caps, b => ∃ caps', b = .handler r caps' ∧ caps.Perm caps'
  | .bot_c, _ => True

theorem SubCShape.refl : ∀ a : CTy, SubCShape a a
  | .ret _ => ⟨_, rfl, .refl⟩
  | .fn es vs cs r => ⟨es, vs, cs, r, rfl, fun _ h => h, SubVs.refl' vs, SubCs.refl' cs, .refl⟩
  | .bundle fs => ⟨fs, rfl, SubFields.refl' fs⟩
  | .handler _ caps => ⟨caps, rfl, .refl caps⟩
  | .bot_c => trivial

theorem subC_shape (h : SubC a b) : SubCShape a b := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  case refl r => exact SubCShape.refl r
  case trans a b c _ _ iha ihb =>
    cases a with
    | ret x =>
      obtain ⟨y, rfl, hy⟩ := iha
      obtain ⟨z, rfl, hz⟩ := ihb
      exact ⟨z, rfl, .trans hy hz⟩
    | fn es vs cs r =>
      obtain ⟨es', vs', cs', r', rfl, he, hv, hc, hr⟩ := iha
      obtain ⟨es'', vs'', cs'', r'', rfl, he', hv', hc', hr'⟩ := ihb
      exact ⟨_, _, _, _, rfl, fun x hx => he' x (he x hx), hv'.trans' hv, hc'.trans' hc, .trans hr hr'⟩
    | bundle fs =>
      obtain ⟨gs, rfl, hg⟩ := iha
      obtain ⟨hs, rfl, hh⟩ := ihb
      exact ⟨hs, rfl, hg.trans' hh⟩
    | handler r caps =>
      obtain ⟨c1, rfl, h1⟩ := iha
      obtain ⟨c2, rfl, h2⟩ := ihb
      exact ⟨c2, rfl, h1.trans h2⟩
    | bot_c => trivial
  case ret a b h _ => exact ⟨b, rfl, h⟩
  case fn he hv hc hr _ _ _ => exact ⟨_, _, _, _, rfl, he, hv, hc, hr⟩
  case bundle h _ => exact ⟨_, rfl, h⟩
  case handler h => exact ⟨_, rfl, h⟩

/- A computation returning plain data, which is global (spec :180). -/
def CTy.plainRet : CTy → Bool
  | .ret t => t.plain
  | _ => false

/- A head of type `q` widens to `r` through plain data, which is global: `q` returns plain
data, or never returns, and `r` returns. -/
def CTy.plainVia (q r : CTy) : Bool :=
  match r with
  | .ret _ => (match q with
    | .ret a => a.plain
    | .bot_c => true
    | _ => false)
  | _ => false

/- A head type and locality reach the judged ones by subtyping and widening the locality,
and then the judged type is formed in the judged locality. Plain data reaches every
locality. -/
def Widen (s : Scope) (q : CTy) (mq : Scope) (r : CTy) (m : Scope) : Prop :=
  (q = r ∧ (mq = m ∨ (q.plainRet = true ∧ m = []))) ∨
  (SubC q r ∧ CWF m [] r ∧ (mq <:+ m ∨ q.plainVia r = true) ∧ m <:+ s)

theorem CompTy.toGlobal (hc : CompTy sig s A Γ Δ es c q mq) (hq : q.plainRet = true) :
    CompTy sig s A Γ Δ es c q [] := by
  cases q <;> simp only [CTy.plainRet, Bool.false_eq_true] at hq
  exact .plain hc hq

theorem Widen.cast (h : Widen s q mq r m) (hc : CompTy sig s A Γ Δ es c q mq) :
    CompTy sig s A Γ Δ es c r m := by
  rcases h with ⟨rfl, rfl | ⟨hq, rfl⟩⟩ | ⟨hs, hw, hmm | hq, hm⟩
  · exact hc
  · exact hc.toGlobal hq
  · exact .sub hc hs hw hmm hm
  · cases r <;> simp only [CTy.plainVia, Bool.false_eq_true] at hq
    cases q <;> simp only [Bool.false_eq_true] at hq
    · have hp := hq
      exact .sub (.plain hc hp) hs hw List.nil_suffix hm
    · have hc' := CompTy.sub hc .bot_c (.ret .bot_v) (List.suffix_refl _) hc.locality
      exact .sub (.plain hc' rfl) (.ret .bot_v) hw List.nil_suffix hm

theorem Widen.sub (h : Widen s q mq r m) : SubC q r := by
  rcases h with ⟨rfl, -⟩ | ⟨hs, _⟩
  · exact .refl
  · exact hs

theorem Widen.reach (h : Widen s q mq r m) : mq <:+ m ∨ q.plainVia r = true := by
  rcases h with ⟨rfl, rfl | ⟨hq, -⟩⟩ | ⟨_, _, hmm, _⟩
  · exact .inl (List.suffix_refl _)
  · right; cases q <;> simp_all [CTy.plainRet, CTy.plainVia]
  · exact hmm

theorem Widen.loc (h : Widen s q mq r m) (hq : q.plainVia r = false) : mq <:+ m := by
  rcases h.reach with h | h
  · exact h
  · simp [hq] at h

/- Plain data reaches the global locality. -/
theorem Widen.plain (h : Widen s q mq (.ret t) m) (hp : t.plain = true) : Widen s q mq (.ret t) [] := by
  have hpr : CTy.plainRet (.ret t) = true := hp
  rcases h with ⟨rfl, -⟩ | ⟨hs, hw, -, -⟩
  · exact .inl ⟨rfl, .inr ⟨hpr, rfl⟩⟩
  · cases hw with
    | ret hw =>
      refine .inr ⟨hs, .ret (VWF.plain hw hp), .inr ?_, List.nil_suffix⟩
      rcases SubC.plain_of hs hp with rfl | ⟨t0, rfl, hp0⟩
      · rfl
      · exact hp0

/- Widening through plain data survives a larger target. -/
theorem CTy.plainVia_sub {q r t : CTy} (h : q.plainVia r = true) (hs : SubC r t) : q.plainVia t = true := by
  cases r <;> simp only [CTy.plainVia, Bool.false_eq_true] at h
  obtain ⟨y, rfl, _⟩ := subC_shape hs
  exact h

theorem Widen.up (h : Widen s q mq r m) (hm : m <:+ m') (hs : m' <:+ s) (hw : CWF m' [] r) :
    Widen s q mq r m' := .inr ⟨h.sub, hw, h.reach.imp (·.trans hm) id, hs⟩

theorem Widen.trans_sub (h : Widen s q mq r m) (hs : SubC r t) (hw : CWF m' [] t) (hmm : m <:+ m')
    (hm' : m' <:+ s) : Widen s q mq t m' :=
  .inr ⟨.trans h.sub hs, hw, h.reach.imp (·.trans hmm) (CTy.plainVia_sub · hs), hm'⟩

def HeadTy (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext)
    (es : EffectSet) : Comp → CTy → Scope → Prop
  | .var i, r, m => Δ[i]? = some (m, r) ∧ m <:+ s ∧ Included r.effects es ∧ CWF m [] r
  | .ret v, r, m => ∃ t, r = .ret t ∧ ValTy sig s A Γ Δ v t m
  | .letE c b, r, m => ∃ t m₁, CompTy sig s A Γ Δ es c (.ret t) m₁ ∧
      CompTy sig s A ((t, m₁) :: Γ) Δ es b r m
  | .force v, r, m => ValTy sig s A Γ Δ v (.thunk r) m
  | .fn fs vs cs b, r, m => ∃ q m', r = .fn fs vs cs q ∧ m <:+ s ∧ CWF m [] (.fn fs vs cs q) ∧
      CompTy sig (Resource.call 0 :: Scope.shift m) (shiftAbortEnv (AbortEnv.restrict A m))
        (enterValues m vs Γ) (enterContext m cs Δ) fs b q m' ∧ m' <:+ Scope.shift m
  | .app f vs cs, r, m => ∃ fs ts rs mv mc, CompTy sig s A Γ Δ es f (.fn fs ts rs r) m ∧
      Included fs es ∧ ValsTy sig s A Γ Δ vs ts mv ∧ CompsTy sig s A Γ Δ cs rs mc
  | .global n caps, r, m => (∃ f refs, n = f.name ∧ r = f.type refs ∧ f ∈ sig.functions ∧
      References f.capabilities refs ∧ ValsTy sig s A Γ Δ caps (refs.map VTy.cap) m ∧
      Included (refScope refs) s ∧ CWF m [] (f.type refs)) ∨
      (r = .bot_c ∧ m = [] ∧ ∃ f ts mc, n = f.name ∧ f ∈ sig.functions ∧ ValsTy sig s A Γ Δ caps ts mc ∧
        ts.length = f.capabilities.length ∧ (∀ t ∈ ts, t = .bot_v ∨ ∃ c, t = .cap c) ∧ .bot_v ∈ ts)
  | .bundle fs, r, m => ∃ ts, r = .bundle ts ∧ FieldsTy sig s A Γ Δ es fs ts m ∧
      (fs.map Prod.fst).Nodup
  | .bundleApp c tag, r, m => ∃ ts, CompTy sig s A Γ Δ es c (.bundle ts) m ∧ (tag, r) ∈ ts
  | .matchE v bs, r, m => ∃ t mv, ValTy sig s A Γ Δ v t mv ∧ Exhaustive t bs ∧
      CasesTy sig s A Γ Δ es t mv bs r m ∧ CWF m [] r
  | .dup v b, r, m => ∃ t mv, ValTy sig s A Γ Δ v t mv ∧ CompTy sig s A ((t, mv) :: Γ) Δ es b r m
  | .drop v, r, m => ∃ t mv, r = .ret (.tuple []) ∧ m = [] ∧ ValTy sig s A Γ Δ v t mv
  | .handler t cs, r, m => ∃ caps, r = .handler t caps ∧ m <:+ s ∧ VWF m [] t ∧ caps.Nodup ∧
      ClausesTy sig m (AbortEnv.restrict A m) Γ Δ es t cs caps
  | .withE bs b, r, m => ∃ (t : VTy) (L : List Nat), r = .ret t ∧ VWF m [] t ∧
      ((Bindings.names bs).map Prod.fst).Nodup ∧
      BlockHandlersIndependent sig s A Γ Δ es t m bs ∧ m <:+ s ∧
      (∀ l, l ∉ L → l ∉ Scope.labels s →
        CompTy sig (capScope l (Bindings.names bs) ++ s) A
          ((capTypes l (Bindings.names bs)).map (·, capScope l (Bindings.names bs) ++ s) ++ Γ) Δ
          (capRefs l (Bindings.names bs) ++ es) b (.ret t) m)
  | .perform c op vs, r, m => (∃ ref o mv, r = .ret o.result ∧ ValTy sig s A Γ Δ c (.cap ref) m ∧
      OperationAt sig ref.cap op o ∧ ValsTy sig s A Γ Δ vs o.params mv ∧
      VWF (ResumptionScope s) [] o.result) ∨
      (r = .bot_c ∧ m = [] ∧ ∃ mc ts mv, ValTy sig s A Γ Δ c .bot_v mc ∧ ValsTy sig s A Γ Δ vs ts mv)
  | .abort _, _, _ => False
  | .abortAt l v, q, m => ∃ r mb mv, q = .ret .bot_v ∧ m = [] ∧ A.lookup l = some (r, mb) ∧
      Resource.abort l ∈ s ∧ ValTy sig s A Γ Δ v r mv ∧ mv <:+ mb
  | .frame l ns cs b, q, m => ∃ r, q = .ret r ∧ l ∉ Scope.labels s ∧ VWF m [] r ∧
      (ns.map Prod.fst).Nodup ∧ FrameClausesTy sig s A Γ Δ (capRefs l ns ++ es) l r m cs ns ∧
      m <:+ s ∧
      CompTy sig (Resource.abort l :: (capScope l ns ++ s)) ((l, (r, m)) :: A) Γ Δ
        (capRefs l ns ++ es) b (.ret r) m

theorem ClausesTy.effects (h : ClausesTy sig s A Γ Δ es r cs caps) (he : Included es fs) :
    ClausesTy sig s A Γ Δ fs r cs caps := by
  cases h with
  | mk L loc d sd cp hl bd k =>
    exact .mk L loc d sd cp hl (fun cap op o b hc ho hm l hl hs => .effects (bd cap op o b hc ho hm l hl hs) he) k

theorem BlockHandlersIndependent.effects (h : BlockHandlersIndependent sig s A Γ Δ es r m bs)
    (he : Included es fs) : BlockHandlersIndependent sig s A Γ Δ fs r m bs := by
  induction bs with
  | nil => cases h; exact .nil
  | cons b bs ih => cases h with | cons hh hm hb => exact .cons (.effects hh he) hm (ih hb)

theorem FrameClausesTy.effects (h : FrameClausesTy sig s A Γ Δ es l r m cs ns) (he : Included es fs) :
    FrameClausesTy sig s A Γ Δ fs l r m cs ns := by
  cases h with
  | intro sc loc cp sd hsc hms hl bd k =>
    exact .intro sc loc cp sd hsc hms hl (fun a cap op o b hn ho hm => .effects (bd a cap op o b hn ho hm) he) k

theorem FieldsTy.effects {fs0 : List (String × Comp)} (h : FieldsTy sig s A Γ Δ es fs0 ts m)
    (he : Included es fs) : FieldsTy sig s A Γ Δ fs fs0 ts m := by
  induction fs0 generalizing ts m with
  | nil => cases h; exact .nil
  | cons x xs ih => cases h with | cons hc hs hm => exact .cons (.effects hc he) (ih hs) hm

theorem CasesTy.effects {bs : List (Pat × Comp)} (h : CasesTy sig s A Γ Δ es t mv bs r m)
    (he : Included es fs) : CasesTy sig s A Γ Δ fs t mv bs r m := by
  induction bs generalizing m with
  | nil => cases h; exact .nil
  | cons x xs ih => cases h with | cons hp hb hs hm => exact .cons hp (.effects hb he) (ih hs) hm

theorem head_effects (h : HeadTy sig s A Γ Δ es c r m) (he : Included es fs) :
    HeadTy sig s A Γ Δ fs c r m := by
  cases c with
  | var i => obtain ⟨h1, h2, h3, h4⟩ := h; exact ⟨h1, h2, fun x hx => he x (h3 x hx), h4⟩
  | ret v => simpa only [HeadTy] using h
  | letE c b => obtain ⟨t, m₁, hc, hb⟩ := h; exact ⟨t, m₁, .effects hc he, .effects hb he⟩
  | force v => simpa only [HeadTy] using h
  | fn => simpa only [HeadTy] using h
  | app f vs cs =>
    obtain ⟨fs0, ts, rs, mv, mc, hf, hi, hv, hc⟩ := h
    exact ⟨fs0, ts, rs, mv, mc, .effects hf he, fun x hx => he x (hi x hx), hv, hc⟩
  | global => simpa only [HeadTy] using h
  | bundle fs =>
    obtain ⟨ts, rfl, hf, hn⟩ := h
    exact ⟨ts, rfl, hf.effects he, hn⟩
  | bundleApp c tag => obtain ⟨ts, hc, hm⟩ := h; exact ⟨ts, .effects hc he, hm⟩
  | matchE v bs =>
    obtain ⟨t, mv, hv, hx, hc, hw⟩ := h
    exact ⟨t, mv, hv, hx, hc.effects he, hw⟩
  | dup v b => obtain ⟨t, mv, hv, hb⟩ := h; exact ⟨t, mv, hv, .effects hb he⟩
  | drop v => simpa only [HeadTy] using h
  | handler t cs =>
    obtain ⟨caps, rfl, hms, hw, hn, hc⟩ := h
    exact ⟨caps, rfl, hms, hw, hn, hc.effects he⟩
  | withE bs b =>
    obtain ⟨t, L, rfl, hw, hn, hh, hms, hb⟩ := h
    exact ⟨t, L, rfl, hw, hn, hh.effects he, hms,
      fun l hl hs => .effects (hb l hl hs) (Included.append_left' he _)⟩
  | perform => simpa only [HeadTy] using h
  | abort => simp only [HeadTy] at h
  | abortAt => simpa only [HeadTy] using h
  | frame l ns cs b =>
    obtain ⟨r, rfl, hf, hw, hn, hc, hms, hb⟩ := h
    exact ⟨r, rfl, hf, hw, hn, hc.effects (Included.append_left' he _), hms,
      .effects hb (Included.append_left' he _)⟩

def Exposed (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext)
    (es : EffectSet) (c : Comp) (r : CTy) (m : Scope) : Prop :=
  ∃ q mq, HeadTy sig s A Γ Δ es c q mq ∧ Widen s q mq r m

theorem expose (h : CompTy sig s A Γ Δ es c r m) : Exposed sig s A Γ Δ es c r m := by
  comp_rec (fun _ _ _ _ _ _ _ _ => True)
    (fun s A Γ Δ es c r m _ => Exposed sig s A Γ Δ es c r m) h
  all_goals try (intros; exact True.intro)
  case cvar => intros; exact ⟨_, _, ⟨by assumption, by assumption, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cret => intros; exact ⟨_, _, ⟨_, rfl, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case clet => intros; exact ⟨_, _, ⟨_, _, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cforce => intros; exact ⟨_, _, by assumption, .inl ⟨rfl, .inl rfl⟩⟩
  case cfn =>
    intro m s fs vs cs r A Γ Δ b m' es hms hw hb hm' _
    exact ⟨_, _, ⟨_, _, rfl, hms, hw, hb, hm'⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case capp =>
    intros; exact ⟨_, _, ⟨_, _, _, _, _, by assumption, by assumption, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cglobal =>
    intros
    exact ⟨_, _, .inl ⟨_, _, rfl, rfl, by assumption, by assumption, by assumption, by assumption,
      by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cbundle => intros; exact ⟨_, _, ⟨_, rfl, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cbapp => intros; exact ⟨_, _, ⟨_, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cmatch =>
    intros; exact ⟨_, _, ⟨_, _, by assumption, by assumption, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cdup => intros; exact ⟨_, _, ⟨_, _, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cdrop => intros; exact ⟨_, _, ⟨_, _, rfl, rfl, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case chandler =>
    intro m s r caps A Γ Δ es cs hms hw hn hc _
    exact ⟨_, _, ⟨_, rfl, hms, hw, hn, hc⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cwith =>
    intro m r bs s A Γ Δ es b L hw hn hh hms hb _ _
    exact ⟨_, _, ⟨_, _, rfl, hw, hn, hh, hms, hb⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cabort =>
    intros; exact ⟨_, _, ⟨_, _, _, rfl, rfl, by assumption, by assumption, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cperform =>
    intros; exact ⟨_, _, .inl ⟨_, _, _, rfl, by assumption, by assumption, by assumption, by assumption⟩,
      .inl ⟨rfl, .inl rfl⟩⟩
  case cpbot =>
    intros; exact ⟨_, _, .inr ⟨rfl, rfl, _, _, _, by assumption, by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cgbot =>
    intros
    exact ⟨_, _, .inr ⟨rfl, rfl, _, _, _, rfl, by assumption, by assumption, by assumption, by assumption,
      by assumption⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case cframe =>
    intro l s m r ns es A Γ Δ cs b hl hw hn hc hms hb _ _
    exact ⟨_, _, ⟨_, rfl, hl, hw, hn, hc, hms, hb⟩, .inl ⟨rfl, .inl rfl⟩⟩
  case csub =>
    intros; rename_i hs hw hmm hm' ih
    obtain ⟨q, mq, hq, hw0⟩ := ih
    exact ⟨q, mq, hq, hw0.trans_sub hs hw hmm hm'⟩
  case cplain =>
    intros; rename_i hp ih
    obtain ⟨q, mq, hq, hw0⟩ := ih
    exact ⟨q, mq, hq, hw0.plain hp⟩
  case ceff =>
    intros; rename_i he ih
    obtain ⟨q, mq, hq, hw0⟩ := ih
    exact ⟨q, mq, head_effects hq he, hw0⟩

theorem ret_inv (h : CompTy sig s A Γ Δ es (.ret v) (.ret t) m) : ValTy sig s A Γ Δ v t m := by
  obtain ⟨q, mq, ⟨t0, rfl, hv⟩, hw⟩ := expose h
  rcases hw with ⟨he, rfl | ⟨hp, rfl⟩⟩ | ⟨hs, hwf, hmm | hp, hms⟩
  · cases he; exact hv
  · cases he; exact (hv.global hp).of_global
  · obtain ⟨y, hy, hsub⟩ := subC_shape hs
    cases hy
    cases hwf with | ret hwf => exact .sub hv hsub hwf hmm hms
  · obtain ⟨y, hy, hsub⟩ := subC_shape hs
    cases hy
    cases hwf with | ret hwf => exact .sub (hv.global hp).of_global hsub hwf List.nil_suffix hms

/-- Clause typing only asks which caps a handler provides, not their order. -/
theorem ClausesTy.perm (h : ClausesTy sig s A Γ Δ es r cs caps) (hp : caps.Perm caps') :
    ClausesTy sig s A Γ Δ es r cs caps' := by
  cases h with
  | mk L loc h1 h2 h3 hl h4 h5 =>
    refine .mk L loc (fun cap hc => h1 cap (hp.mem_iff.mpr hc)) (fun cap op ts b hm => ?_)
      (fun cap hc => h3 cap (hp.mem_iff.mpr hc)) hl
      (fun cap op o b hc => h4 cap op o b (hp.mem_iff.mpr hc)) h5
    obtain ⟨hc, ho⟩ := h2 cap op ts b hm
    exact ⟨hp.mem_iff.mp hc, ho⟩

/- A handler is formed at some locality inside the judged one. -/
theorem handler_inv (h : CompTy sig s A Γ Δ es (.handler t cs) (.handler r caps) m) :
    t = r ∧ ∃ mh, mh <:+ m ∧ mh <:+ s ∧ VWF mh [] r ∧ caps.Nodup ∧
      ClausesTy sig mh (AbortEnv.restrict A mh) Γ Δ es r cs caps := by
  obtain ⟨q, mq, ⟨caps0, rfl, hms, hw, hn, hc⟩, hwd⟩ := expose h
  obtain ⟨caps1, he, hp⟩ := subC_shape hwd.sub
  cases he
  exact ⟨rfl, mq, hwd.loc rfl, hms, hw, hp.nodup_iff.mp hn, hc.perm hp⟩

end Lumo.Soundness.Unified
